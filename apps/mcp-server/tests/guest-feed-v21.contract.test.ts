// guest-feed v2.1 (accepted for DEV only, 2026-12-12): moderation and the emergency brake over the CLI.
// - cai.event.36: moderation with the v2 fields (no name or contact of a reporter, no guest e-mail, no
//   address of a suspicious image), approve with leinwand and the freigabe_stand of the preview,
//   leinwand (off at once, on after a confirmation), report_decide (always a confirmation), every write
//   checks first that the post or report is in the moderation list of this event (GF21-A3).
// - cai.event.43.live_pause: get and set; on at once, off only after a confirmation (GF21-A4); never over
//   the feature_profile of an event (GF21-A6).
import { describe, expect, test } from "bun:test";

import { createConnectorError, publicReasonSentence, type JsonValue } from "@comvenio/connector-contracts";

import { availableIn } from "../src/domain-runtime.ts";
import { DEVELOPMENT_RELEASED_ACTION_IDS } from "../src/development-only.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import { createK8ToolSets } from "../src/tools/event-plan/tool-sets.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const fest = "23232323-2323-4232-8232-232323232323";
const area = "33333333-3333-4333-8333-333333333333";
const post = "66666666-6666-4666-8666-666666666666";
const otherPost = "67676767-6767-4676-8676-676767676767";
const report1 = "88888888-8888-4888-8888-888888888881";
const report2 = "88888888-8888-4888-8888-888888888882";
const foreignReport = "88888888-8888-4888-8888-888888888899";
const subject = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const context = { club_id: club, subject_id: subject, request_id: "synthetic" } as Args[3];

const FEED = "cai.event.36.feed_list_post_moderation_approve_reject" as const;
const PAUSE = "cai.event.43.live_pause" as const;
const MODERATION = `/event-feed/${event}/moderation`;
const STAND_1 = "2027-06-13T10:00:00Z";
const STAND_2 = "2027-06-13T10:05:00Z";
const HINT = "Bild auffällig, im Planer ansehen";

const reportRow = (over: Record<string, unknown> = {}) => ({
  id: report1, grund: "persoenlichkeitsrecht", begruendung: "Ich bin auf dem Bild.", betroffen: "abgebildet", sperrt: true, angemeldet: false,
  created_at: "2027-06-13T11:00:00Z", entscheidung: null, entscheidung_begruendung: null, entschieden_at: null,
  // never delivered by the service of the moderation list; a later version must not pass them on either
  name: "Meldende Person", kontakt: "meldung@example.org",
  ...over,
});
const postRow = (over: Record<string, unknown> = {}) => ({
  id: post, body: "Schöner Festzug!", guest_name: "Gast Muster", author_name: "Gast Muster", guest_email: "gast@example.org",
  posted_as_club_id: null, image_url: null, media_type: "text", moderation_status: "pending", hidden_by_admin: false,
  flagged_for_review: false, reported_count: 0, created_at: "2027-06-13T10:00:00Z", published_at: null,
  pruefung: "unauffaellig", vorlage_grund: "Freigabe durch den Verein eingestellt", ort_area_id: area, ort_herkunft: "qr",
  leinwand_wunsch: true, leinwand: false, personen: "keine", meldung_offen: false, vorlaeufig_verborgen: false,
  freigabe_stand: STAND_1, meldungen: [], ...over,
});

interface Fake { client: Args[4]; requests: any[]; rows: any[]; festival: Record<string, unknown>; fail: Map<string, Error> }
function fake(rows: any[], eventOver: Record<string, unknown> = {}): Fake {
  const state: Fake = { client: null as never, requests: [], rows, festival: {}, fail: new Map() };
  state.client = {
    request: async (r: any) => {
      state.requests.push(r);
      const key = `${r.method} ${r.path}`;
      const failure = state.fail.get(key);
      if (failure) throw failure;
      if (key === `GET /events/${event}`) return { id: event, club_id: club, title: "Gründungsfest", parent_event_id: null, feature_profile: { live_mitmachen_pausiert: true }, ...eventOver };
      if (key === `GET /events/${fest}`) return { id: fest, club_id: club, title: "Fest", parent_event_id: null, feature_profile: { live_mitmachen_pausiert: false }, ...state.festival };
      if (key === `GET ${MODERATION}`) return state.rows;
      if (key === `GET /events/areas/by-event/${event}`) return [{ id: area, name: "Festzelt" }];
      if (r.method === "POST" && /\/event-feed\/posts\/[^/]+\/(approve|leinwand)$/u.test(r.path)) {
        const current = state.rows.find((row) => r.path.includes(row.id));
        if (r.body?.freigabe_stand !== undefined && r.body.freigabe_stand !== current?.freigabe_stand) {
          throw createConnectorError({ code: "CONFLICT", message: "Der Beitrag wurde inzwischen geändert.", request_id: "synthetic", retryable: false, detail: "neu_pruefen" });
        }
        return { ...current, moderation_status: "approved", leinwand: r.body?.leinwand ?? current?.leinwand };
      }
      if (r.method === "POST" && r.path.endsWith("/entscheidung")) return { report_ids: [report1], entscheidung: r.body.entscheidung, meldung_offen: false, vorlaeufig_verborgen: false, hidden_by_admin: r.body.entscheidung === "entfernt" };
      if (r.method === "PUT" && r.path === `/events/${fest}/live-pause`) return { pausiert: r.body.pausiert };
      throw new Error(`unexpected ${key}`);
    },
  } as unknown as Args[4];
  return state;
}
const parse = (action: keyof typeof K8_ACTION_SCHEMAS, raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[action].input.safeParse({ club_id: club, ...raw });
const input = (action: keyof typeof K8_ACTION_SCHEMAS, raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as Args[2];
const writes = (f: Fake) => f.requests.filter((r) => r.method === "POST" || r.method === "PUT" || r.method === "PATCH");

// The tool set as the runtime runs it: preview, confirmation, write.
const capability = {
  subject_id: subject, member_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", club_id: club, department_ids: [], permissions: { manage_events: true },
  sources: [], capability_version: "E".repeat(43), generated_at: "2026-12-12T12:00:00.000Z", observed_at: "2026-12-12T12:00:00.000Z", expires_at: "2099-12-12T12:05:00.000Z",
} as any;
const toolContext = {
  request_id: "11111111-1111-4111-8111-111111111111", surface: "mcp", provider: "anthropic", subject_id: subject,
  oauth_grant_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", club_id: club, department_id: null, scopes: ["event.write", "event.read"],
  capability_version: "E".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
} as any;
function toolSet(f: Fake) {
  return createK8ToolSets({ client: f.client, write_safety: { async execute(_request, mutation) { return mutation(); } } }).event;
}
const call = (set: ReturnType<typeof toolSet>, action: string, raw: Record<string, unknown>, confirmation?: any) =>
  set.execute({ action_id: action as never, input: { club_id: club, ...raw, ...(confirmation ? { confirmation } : {}) }, context: toolContext, capability_snapshot: capability });
const confirmationOf = (answer: any) => ({ preview_id: answer.result.preview.preview_id, confirmation_token: answer.result.preview.confirmation_token });

describe("guest-feed v2.1 § 1 Nr. 1: moderation reads the v2 fields and nothing private", () => {
  test("the v2 fields and the reports are there, name, contact and guest e-mail are not", async () => {
    const f = fake([postRow({ meldung_offen: true, vorlaeufig_verborgen: true, meldungen: [reportRow()] })]);
    const result = await executeK8Operation(FEED, "moderation", input(FEED, { operation: "moderation", event_id: event }), context, f.client) as any;
    expect(K8_ACTION_SCHEMAS[FEED].output.safeParse(result).success).toBe(true);
    expect(result[0]).toMatchObject({
      id: post, pruefung: "unauffaellig", vorlage_grund: "Freigabe durch den Verein eingestellt", ort_area_id: area, ort_herkunft: "qr",
      leinwand_wunsch: true, leinwand: false, personen: "keine", meldung_offen: true, vorlaeufig_verborgen: true, freigabe_stand: STAND_1, thumb_url: null,
    });
    expect(result[0].meldungen[0]).toEqual({
      id: report1, grund: "persoenlichkeitsrecht", begruendung: "Ich bin auf dem Bild.", betroffen: "abgebildet", sperrt: true, angemeldet: false,
      created_at: "2027-06-13T11:00:00Z", entscheidung: null, entscheidung_begruendung: null, entschieden_at: null,
    });
    const text = JSON.stringify(result);
    for (const secret of ["Meldende Person", "meldung@example.org", "gast@example.org", "guest_email", "kontakt"]) expect(text).not.toContain(secret);
    // The output schema alone keeps them out as well, whatever a later handler sends (GF21-A2).
    const raw = K8_ACTION_SCHEMAS[FEED].output.safeParse([postRow({ meldungen: [reportRow()] })]);
    expect(raw.success).toBe(true);
    const shaped = JSON.stringify(raw.success ? raw.data : null);
    for (const secret of ["Meldende Person", "meldung@example.org", "gast@example.org"]) expect(shaped).not.toContain(secret);
  });

  test("a suspicious image comes without any address, only the notice", async () => {
    const f = fake([postRow({ pruefung: "auffaellig", image_url: "https://files.example/grosses-bild.jpg", thumb_url: "https://files.example/klein.jpg", media_type: "image" })]);
    const result = await executeK8Operation(FEED, "moderation", input(FEED, { operation: "moderation", event_id: event }), context, f.client) as any;
    expect(result[0].image_url).toBeNull();
    expect(result[0].thumb_url).toBeNull();
    expect(result[0].bild_hinweis).toBe(HINT);
    expect(JSON.stringify(result)).not.toContain("files.example");
    const shaped = K8_ACTION_SCHEMAS[FEED].output.safeParse(result);
    expect(shaped.success).toBe(true);
  });

  test("an unsuspicious image keeps its address, no notice", async () => {
    const f = fake([postRow({ image_url: "https://files.example/gross.jpg", thumb_url: "https://files.example/klein.jpg", media_type: "image" })]);
    const result = await executeK8Operation(FEED, "moderation", input(FEED, { operation: "moderation", event_id: event }), context, f.client) as any;
    expect(result[0]).toMatchObject({ image_url: "https://files.example/gross.jpg", thumb_url: "https://files.example/klein.jpg", bild_hinweis: null });
  });

  test("unknown values are given raw, no failure (GF21-A5)", async () => {
    const f = fake([postRow({ pruefung: "x", vorlage_grund: "z", ort_herkunft: "w", personen: "v", meldungen: [reportRow({ grund: "y", betroffen: "u" })] })]);
    const result = await executeK8Operation(FEED, "moderation", input(FEED, { operation: "moderation", event_id: event }), context, f.client) as any;
    expect(K8_ACTION_SCHEMAS[FEED].output.safeParse(result).success).toBe(true);
    expect(result[0]).toMatchObject({ pruefung: "x", vorlage_grund: "z", ort_herkunft: "w", personen: "v" });
    expect(result[0].meldungen[0]).toMatchObject({ grund: "y", betroffen: "u" });
  });

  test("an older service without the v2 fields still answers", async () => {
    const f = fake([{ id: post, body: "Hallo", author_name: "Gast", moderation_status: "pending", hidden_by_admin: false, flagged_for_review: false, reported_count: 0, created_at: "2027-06-13T10:00:00Z", published_at: null }]);
    const result = await executeK8Operation(FEED, "moderation", input(FEED, { operation: "moderation", event_id: event }), context, f.client) as any;
    expect(K8_ACTION_SCHEMAS[FEED].output.safeParse(result).success).toBe(true);
    expect(result[0]).toMatchObject({ pruefung: null, meldungen: [], leinwand: false, meldung_offen: false });
  });
});

describe("guest-feed v2.1 § 1 Nr. 2: approve sends the stand of the preview", () => {
  test("input: leinwand is a boolean, confirmable", () => {
    expect(parse(FEED, { operation: "approve", event_id: event, post_id: post, leinwand: false }).success).toBe(true);
    expect(parse(FEED, { operation: "approve", event_id: event, post_id: post }).success).toBe(true);
    expect(parse(FEED, { operation: "approve", event_id: event, post_id: post, leinwand: "nein" }).success).toBe(false);
  });

  test("preview, then confirmation: the body carries exactly the stand the preview read", async () => {
    const f = fake([postRow()]);
    const set = toolSet(f);
    const first = await call(set, FEED, { operation: "approve", event_id: event, post_id: post });
    expect(first.status).toBe("confirmation_required");
    expect(writes(f)).toHaveLength(0);
    const preview = (first.result as any).preview;
    expect(preview.bound).toBeUndefined();
    const summary = String(preview.safe_summary);
    expect(summary).toContain("Passt die Angabe zu Personen? Minderjährige mit Alkohol nicht freigeben.");
    expect(summary).toContain("Festzelt");
    expect(JSON.stringify(preview.effects)).toContain("Schöner Festzug!");
    const second = await call(set, FEED, { operation: "approve", event_id: event, post_id: post }, confirmationOf(first));
    expect(second.status).toBe("completed");
    expect(writes(f)).toHaveLength(1);
    expect(writes(f)[0]).toMatchObject({ method: "POST", path: `/event-feed/posts/${post}/approve`, body: { freigabe_stand: STAND_1 } });
  });

  test("a post changed between preview and confirmation: 409 neu_pruefen is passed on, no second try", async () => {
    const f = fake([postRow()]);
    const set = toolSet(f);
    const first = await call(set, FEED, { operation: "approve", event_id: event, post_id: post });
    f.rows[0] = postRow({ freigabe_stand: STAND_2, body: "Geänderter Text" });
    await expect(call(set, FEED, { operation: "approve", event_id: event, post_id: post }, confirmationOf(first))).rejects.toMatchObject({ code: "CONFLICT", detail: "neu_pruefen" });
    expect(writes(f)).toHaveLength(1);
    expect(writes(f)[0].body.freigabe_stand).toBe(STAND_1);
  });

  test("approve with leinwand false sends leinwand false (Nur Seite)", async () => {
    const f = fake([postRow()]);
    const set = toolSet(f);
    const first = await call(set, FEED, { operation: "approve", event_id: event, post_id: post, leinwand: false });
    expect(String((first.result as any).preview.safe_summary)).toContain("Nur Seite");
    await call(set, FEED, { operation: "approve", event_id: event, post_id: post, leinwand: false }, confirmationOf(first));
    expect(writes(f)[0].body).toEqual({ leinwand: false, freigabe_stand: STAND_1 });
  });

  test("approve without leinwand sends none: the wish of the guest decides at the service", async () => {
    const f = fake([postRow()]);
    const set = toolSet(f);
    const first = await call(set, FEED, { operation: "approve", event_id: event, post_id: post });
    await call(set, FEED, { operation: "approve", event_id: event, post_id: post }, confirmationOf(first));
    expect(writes(f)[0].body).toEqual({ freigabe_stand: STAND_1 });
  });

  test("the refusals of the service are passed on with their code", async () => {
    for (const detail of ["leinwand_nicht_erlaubt", "meldung_offen"]) {
      const f = fake([postRow()]);
      f.fail.set(`POST /event-feed/posts/${post}/approve`, createConnectorError({ code: "CONFLICT", message: "x", request_id: "synthetic", retryable: false, detail }));
      const set = toolSet(f);
      const first = await call(set, FEED, { operation: "approve", event_id: event, post_id: post, leinwand: true });
      await expect(call(set, FEED, { operation: "approve", event_id: event, post_id: post, leinwand: true }, confirmationOf(first))).rejects.toMatchObject({ code: "CONFLICT", detail });
      expect(writes(f)).toHaveLength(1);
      expect(publicReasonSentence("CONFLICT", detail, "de")).not.toBeNull();
      expect(publicReasonSentence("CONFLICT", detail, "en")).not.toBeNull();
    }
    expect(publicReasonSentence("CONFLICT", "neu_pruefen", "de")).not.toBeNull();
    expect(publicReasonSentence("CONFLICT", "neu_pruefen", "en")).not.toBeNull();
  });

  // guest-feed v2.2 § 1 Nr. 5 replaces this case: a suspicious image is no longer released over the CLI,
  // the call stops before any preview (guest-feed-v22.contract.test.ts).
  test("a suspicious image: approve stops before the preview (v2.2 § 1 Nr. 5)", async () => {
    const f = fake([postRow({ pruefung: "auffaellig", image_url: "https://files.example/gross.jpg", media_type: "image" })]);
    await expect(call(toolSet(f), FEED, { operation: "approve", event_id: event, post_id: post })).rejects.toMatchObject({ code: "VALIDATION_FAILED", detail: "bild_im_planer_pruefen" });
    expect(writes(f)).toHaveLength(0);
  });

  test("the preview tells an open report", async () => {
    const f = fake([postRow({ meldung_offen: true, meldungen: [reportRow()] })]);
    const first = await call(toolSet(f), FEED, { operation: "approve", event_id: event, post_id: post });
    expect(String((first.result as any).preview.safe_summary)).toContain("Meldung");
    expect(JSON.stringify(first.result)).not.toContain("meldung@example.org");
  });
});

describe("guest-feed v2.1 § 1 Nr. 3: leinwand", () => {
  test("off is written at once, without a confirmation, with the stand read", async () => {
    const f = fake([postRow({ leinwand: true })]);
    const answer = await call(toolSet(f), FEED, { operation: "leinwand", event_id: event, post_id: post, leinwand: false });
    expect(answer.status).toBe("completed");
    expect(writes(f)).toHaveLength(1);
    expect(writes(f)[0]).toMatchObject({ path: `/event-feed/posts/${post}/leinwand`, body: { leinwand: false, freigabe_stand: STAND_1 } });
  });

  test("on needs the confirmation first and sends the stand of the preview", async () => {
    const f = fake([postRow()]);
    const set = toolSet(f);
    const first = await call(set, FEED, { operation: "leinwand", event_id: event, post_id: post, leinwand: true });
    expect(first.status).toBe("confirmation_required");
    expect(writes(f)).toHaveLength(0);
    expect(String((first.result as any).preview.safe_summary)).toContain("Minderjährige mit Alkohol nicht freigeben.");
    f.rows[0] = postRow({ freigabe_stand: STAND_2 });
    await expect(call(set, FEED, { operation: "leinwand", event_id: event, post_id: post, leinwand: true }, confirmationOf(first))).rejects.toMatchObject({ detail: "neu_pruefen" });
    expect(writes(f)).toHaveLength(1);
    expect(writes(f)[0].body).toEqual({ leinwand: true, freigabe_stand: STAND_1 });
  });

  test("on, after the confirmation, goes through", async () => {
    const f = fake([postRow()]);
    const set = toolSet(f);
    const first = await call(set, FEED, { operation: "leinwand", event_id: event, post_id: post, leinwand: true });
    const second = await call(set, FEED, { operation: "leinwand", event_id: event, post_id: post, leinwand: true }, confirmationOf(first));
    expect(second.status).toBe("completed");
    expect(writes(f)[0].body).toEqual({ leinwand: true, freigabe_stand: STAND_1 });
  });

  test("a confirmation for one post does not confirm another", async () => {
    const f = fake([postRow(), postRow({ id: otherPost })]);
    const set = toolSet(f);
    const first = await call(set, FEED, { operation: "leinwand", event_id: event, post_id: post, leinwand: true });
    await expect(call(set, FEED, { operation: "leinwand", event_id: event, post_id: otherPost, leinwand: true }, confirmationOf(first))).rejects.toThrow();
    expect(writes(f)).toHaveLength(0);
  });
});

describe("guest-feed v2.1 GF21-A3: a post of another event is never touched", () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ["approve", { operation: "approve", event_id: event, post_id: otherPost }],
    ["leinwand", { operation: "leinwand", event_id: event, post_id: otherPost, leinwand: false }],
    ["reject", { operation: "reject", event_id: event, post_id: otherPost }],
    ["edit", { operation: "edit", event_id: event, post_id: otherPost, changes: { body: "Hallo" } }],
  ];
  for (const [name, raw] of cases) {
    test(`${name} stops before the write with feed_post_unknown`, async () => {
      const f = fake([postRow()]);
      await expect(executeK8Operation(FEED, name, input(FEED, raw), context, f.client)).rejects.toMatchObject({ code: "NOT_FOUND", detail: "feed_post_unknown" });
      expect(writes(f)).toHaveLength(0);
    });
  }

  test("approve and leinwand on: the preview already refuses", async () => {
    const f = fake([postRow()]);
    const set = toolSet(f);
    await expect(call(set, FEED, { operation: "approve", event_id: event, post_id: otherPost })).rejects.toMatchObject({ detail: "feed_post_unknown" });
    await expect(call(set, FEED, { operation: "leinwand", event_id: event, post_id: otherPost, leinwand: true })).rejects.toMatchObject({ detail: "feed_post_unknown" });
    expect(writes(f)).toHaveLength(0);
  });

  test("the event of another club is refused before the feed is read", async () => {
    const f = fake([postRow()], { club_id: "99999999-9999-4999-8999-999999999999" });
    await expect(executeK8Operation(FEED, "approve", input(FEED, { operation: "approve", event_id: event, post_id: post }), context, f.client)).rejects.toMatchObject({ detail: "event_not_in_club" });
    expect(f.requests.every((r) => r.service !== "message")).toBe(true);
  });

  test("the sentences exist in both languages", () => {
    for (const reason of ["feed_post_unknown", "feed_report_unknown"]) {
      expect(publicReasonSentence("NOT_FOUND", reason, "de")).not.toBeNull();
      expect(publicReasonSentence("NOT_FOUND", reason, "en")).not.toBeNull();
    }
  });
});

describe("guest-feed v2.1 § 1 Nr. 4: report_decide", () => {
  const base = { operation: "report_decide", event_id: event, report_id: report1, entscheidung: "entfernt", begruendung: "Die abgebildete Person widerspricht." };

  test("input: the reason is mandatory, 1 to 1000 characters, at most 50 further reports", () => {
    expect(parse(FEED, base).success).toBe(true);
    expect(parse(FEED, { ...base, begruendung: undefined }).success).toBe(false);
    expect(parse(FEED, { ...base, begruendung: "   " }).success).toBe(false);
    expect(parse(FEED, { ...base, begruendung: "x".repeat(1001) }).success).toBe(false);
    expect(parse(FEED, { ...base, entscheidung: "vielleicht" }).success).toBe(false);
    expect(parse(FEED, { ...base, weitere_report_ids: Array.from({ length: 51 }, () => report2) }).success).toBe(false);
    expect(parse(FEED, { ...base, weitere_report_ids: ["keine-kennung"] }).success).toBe(false);
  });

  test("always a confirmation: the preview names the post, every report and the consequence", async () => {
    const f = fake([postRow({ meldung_offen: true, meldungen: [reportRow(), reportRow({ id: report2, grund: "beleidigung", betroffen: null })] })]);
    const set = toolSet(f);
    const first = await call(set, FEED, { ...base, weitere_report_ids: [report2] });
    expect(first.status).toBe("confirmation_required");
    expect(writes(f)).toHaveLength(0);
    const preview = (first.result as any).preview;
    expect(String(preview.safe_summary)).toContain("verborgen, Mitteilung an Meldende und Absender");
    const effects = JSON.stringify(preview.effects);
    expect(effects).toContain("persoenlichkeitsrecht");
    expect(effects).toContain("beleidigung");
    expect(effects).not.toContain("meldung@example.org");
    expect(effects).not.toContain("Meldende Person");
    const second = await call(set, FEED, { ...base, weitere_report_ids: [report2] }, confirmationOf(first));
    expect(second.status).toBe("completed");
    expect(writes(f)).toHaveLength(1);
    expect(writes(f)[0]).toMatchObject({ method: "POST", path: `/event-feed/reports/${report1}/entscheidung`, body: { entscheidung: "entfernt", begruendung: "Die abgebildete Person widerspricht.", weitere_report_ids: [report2] } });
  });

  test("bleibt names its consequence", async () => {
    const f = fake([postRow({ meldung_offen: true, meldungen: [reportRow({ betroffen: null, grund: "sonstiges" })] })]);
    const first = await call(toolSet(f), FEED, { ...base, entscheidung: "bleibt" });
    expect(String((first.result as any).preview.safe_summary)).toContain("wieder sichtbar, Mitteilung an Meldende und Absender");
  });

  test("an unknown report stops before the write with feed_report_unknown", async () => {
    const f = fake([postRow({ meldungen: [reportRow()] })]);
    await expect(executeK8Operation(FEED, "report_decide", input(FEED, { ...base, report_id: foreignReport }), context, f.client)).rejects.toMatchObject({ code: "NOT_FOUND", detail: "feed_report_unknown" });
    await expect(call(toolSet(f), FEED, { ...base, report_id: foreignReport })).rejects.toMatchObject({ detail: "feed_report_unknown" });
    expect(writes(f)).toHaveLength(0);
  });

  test("a further report of another post stops before the write", async () => {
    const f = fake([postRow({ meldungen: [reportRow()] }), postRow({ id: otherPost, meldungen: [reportRow({ id: report2 })] })]);
    await expect(executeK8Operation(FEED, "report_decide", input(FEED, { ...base, weitere_report_ids: [report2] }), context, f.client)).rejects.toMatchObject({ detail: "feed_report_unknown" });
    expect(writes(f)).toHaveLength(0);
  });

  test("422 nur_entfernen is passed on with the sentence of the contract", async () => {
    const f = fake([postRow({ meldungen: [reportRow()] })]);
    f.fail.set(`POST /event-feed/reports/${report1}/entscheidung`, createConnectorError({ code: "VALIDATION_FAILED", message: "x", request_id: "synthetic", retryable: false, detail: "nur_entfernen" }));
    const set = toolSet(f);
    const first = await call(set, FEED, { ...base, entscheidung: "bleibt" });
    await expect(call(set, FEED, { ...base, entscheidung: "bleibt" }, confirmationOf(first))).rejects.toMatchObject({ code: "VALIDATION_FAILED", detail: "nur_entfernen" });
    expect(publicReasonSentence("VALIDATION_FAILED", "nur_entfernen", "de")).toContain("Eine betroffene Person hat gemeldet; nur ‚entfernt‘ ist möglich.");
    expect(publicReasonSentence("VALIDATION_FAILED", "nur_entfernen", "en")).not.toBeNull();
  });

  test("the answer carries the decision and the state of the post", async () => {
    const f = fake([postRow({ meldungen: [reportRow()] })]);
    const result = await executeK8Operation(FEED, "report_decide", input(FEED, base), context, f.client) as any;
    expect(K8_ACTION_SCHEMAS[FEED].output.safeParse(result).success).toBe(true);
    expect(result).toMatchObject({ report_ids: [report1], entscheidung: "entfernt", meldung_offen: false, hidden_by_admin: true });
  });
});

describe("guest-feed v2.1 § 2: cai.event.43.live_pause", () => {
  test("definition: get reads, set is a critical write with the event preflight, scope event.write", () => {
    const ops = K8_ACTION_DEFINITIONS[PAUSE].operations;
    expect(Object.keys(ops).sort()).toEqual(["get", "set"]);
    expect(ops.get!.risk_class).toBe("read");
    expect(ops.set!.risk_class).toBe("critical_write");
    expect(ops.set!.required_scopes).toEqual(["event.write"]);
    expect(ops.set!.permission_policy.all_of).toEqual(["manage_events"]);
    expect(ops.set!.backend_routes[0]).toMatchObject({ method: "GET", service: "event", normalized_path_template: "/events/{event_id}", purpose: "preflight" });
    expect(ops.set!.backend_routes.at(-1)).toMatchObject({ method: "PUT", service: "event", normalized_path_template: "/events/{event_id}/live-pause" });
    // Never over the feature_profile of an event (GF21-A6).
    for (const operation of Object.values(ops)) {
      expect(operation.backend_routes.some((route) => route.method === "PATCH")).toBe(false);
    }
  });

  test("get: the value of the festival; a festival day follows its festival", async () => {
    const f = fake([], { parent_event_id: null });
    const own = await executeK8Operation(PAUSE, "get", input(PAUSE, { operation: "get", event_id: event }), context, f.client) as any;
    expect(own).toEqual({ event_id: event, pausiert: true });
    expect(K8_ACTION_SCHEMAS[PAUSE].output.safeParse(own).success).toBe(true);

    const day = fake([], { parent_event_id: fest, feature_profile: {} });
    const followed = await executeK8Operation(PAUSE, "get", input(PAUSE, { operation: "get", event_id: event }), context, day.client) as any;
    expect(followed).toEqual({ event_id: event, pausiert: false, fest_id: fest });
    expect(K8_ACTION_SCHEMAS[PAUSE].output.safeParse(followed).success).toBe(true);

    day.festival = { feature_profile: { live_mitmachen_pausiert: true } };
    const paused = await executeK8Operation(PAUSE, "get", input(PAUSE, { operation: "get", event_id: event }), context, day.client) as any;
    expect(paused.pausiert).toBe(true);
  });

  test("get: a missing key means false, a festival of another club is not read", async () => {
    const f = fake([], { parent_event_id: null, feature_profile: null });
    expect(await executeK8Operation(PAUSE, "get", input(PAUSE, { operation: "get", event_id: event }), context, f.client)).toEqual({ event_id: event, pausiert: false });
    const foreign = fake([], { parent_event_id: fest, feature_profile: {} });
    foreign.festival = { club_id: "99999999-9999-4999-8999-999999999999" };
    await expect(executeK8Operation(PAUSE, "get", input(PAUSE, { operation: "get", event_id: event }), context, foreign.client)).rejects.toMatchObject({ detail: "event_not_in_club" });
  });

  test("set true is written at once, without a confirmation", async () => {
    const f = fake([]);
    const answer = await call(toolSet(f), PAUSE, { operation: "set", event_id: fest, pausiert: true });
    expect(answer.status).toBe("completed");
    expect(writes(f)).toHaveLength(1);
    expect(writes(f)[0]).toMatchObject({ method: "PUT", path: `/events/${fest}/live-pause`, body: { pausiert: true } });
    expect(answer.result).toEqual({ event_id: fest, pausiert: true });
  });

  test("set false only after the confirmation, with its sentence", async () => {
    const f = fake([]);
    const set = toolSet(f);
    const first = await call(set, PAUSE, { operation: "set", event_id: fest, pausiert: false });
    expect(first.status).toBe("confirmation_required");
    expect(writes(f)).toHaveLength(0);
    expect(String((first.result as any).preview.safe_summary)).toBe("Teilen wird wieder möglich; die Leinwand zeigt wieder freigegebene Momente.");
    const second = await call(set, PAUSE, { operation: "set", event_id: fest, pausiert: false }, confirmationOf(first));
    expect(second.status).toBe("completed");
    expect(writes(f)).toHaveLength(1);
    expect(writes(f)[0].body).toEqual({ pausiert: false });
  });

  test("a confirmation for off is no permission for anything else", async () => {
    const f = fake([]);
    const set = toolSet(f);
    const first = await call(set, PAUSE, { operation: "set", event_id: fest, pausiert: false });
    await expect(call(set, PAUSE, { operation: "set", event_id: event, pausiert: false }, confirmationOf(first))).rejects.toThrow();
    expect(writes(f)).toHaveLength(0);
  });

  test("a festival day: 422 live_pause_requires_festival with its sentence naming the festival", async () => {
    const f = fake([], { parent_event_id: fest });
    f.fail.set(`PUT /events/${event}/live-pause`, createConnectorError({ code: "VALIDATION_FAILED", message: "x", request_id: "synthetic", retryable: false, detail: "live_pause_requires_festival" }));
    await expect(executeK8Operation(PAUSE, "set", input(PAUSE, { operation: "set", event_id: event, pausiert: true }), context, f.client)).rejects.toMatchObject({ code: "VALIDATION_FAILED", detail: "live_pause_requires_festival" });
    const sentence = publicReasonSentence("VALIDATION_FAILED", "live_pause_requires_festival", "de");
    expect(sentence).toContain("Fest");
    expect(sentence).toContain("parent_event_id");
    expect(publicReasonSentence("VALIDATION_FAILED", "live_pause_requires_festival", "en")).toContain("festival");
  });

  test("the event of another club is refused before anything is written", async () => {
    const f = fake([], { club_id: "99999999-9999-4999-8999-999999999999" });
    await expect(executeK8Operation(PAUSE, "set", input(PAUSE, { operation: "set", event_id: event, pausiert: true }), context, f.client)).rejects.toMatchObject({ detail: "event_not_in_club" });
    expect(writes(f)).toHaveLength(0);
  });

  test("the preview of set false on a festival day already says so", async () => {
    const f = fake([], { parent_event_id: fest });
    const definition = K8_ACTION_DEFINITIONS[PAUSE];
    await expect(buildEventPreview(definition, definition.operations.set!, { club_id: club, operation: "set", event_id: event, pausiert: false }, context, f.client)).rejects.toMatchObject({ detail: "live_pause_requires_festival" });
  });
});

describe("guest-feed v2.1 GF21-A7 and § 4: DEV only, routes of cai.event.36", () => {
  test("the new operations and cai.event.43 stand only on DEV", () => {
    expect(DEVELOPMENT_RELEASED_ACTION_IDS.has(PAUSE)).toBe(true);
    expect(availableIn(PAUSE, "development")).toBe(true);
    expect(availableIn(PAUSE, "production")).toBe(false);
    expect(DEVELOPMENT_RELEASED_ACTION_IDS.has(FEED)).toBe(true);
    expect(availableIn(FEED, "production")).toBe(false);
  });

  test("routes and risk of the new and changed operations of cai.event.36", () => {
    const ops = K8_ACTION_DEFINITIONS[FEED].operations;
    expect(Object.keys(ops).sort()).toEqual(["approve", "edit", "leinwand", "list", "moderation", "post", "reject", "report_decide"]);
    expect(ops.leinwand!.risk_class).toBe("critical_write");
    expect(ops.report_decide!.risk_class).toBe("critical_write");
    expect(ops.leinwand!.backend_routes.at(-1)).toMatchObject({ method: "POST", service: "message", normalized_path_template: "/event-feed/posts/{post_id}/leinwand" });
    expect(ops.report_decide!.backend_routes.at(-1)).toMatchObject({ method: "POST", service: "message", normalized_path_template: "/event-feed/reports/{report_id}/entscheidung" });
    for (const name of ["leinwand", "report_decide"]) {
      expect(ops[name]!.permission_policy.all_of).toEqual(["manage_events"]);
      expect(ops[name]!.required_scopes).toEqual(["event.write"]);
      expect(ops[name]!.external_effect).toBe("comvenio_public");
      expect(ops[name]!.backend_routes[0]).toMatchObject({ method: "GET", service: "event", normalized_path_template: "/events/{event_id}", purpose: "preflight" });
    }
  });

  test("the value of a JSON answer never carries the stand of a confirmation", async () => {
    const f = fake([postRow()]);
    const first = await call(toolSet(f), FEED, { operation: "approve", event_id: event, post_id: post });
    const text = JSON.stringify(first as JsonValue);
    expect(text).not.toContain("\"bound\"");
  });
});
