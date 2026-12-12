// guest-feed v2.2 (accepted for DEV only, 2026-12-12) § 1 and § 4: image addresses of cai.event.36 only after an
// explicitly unsuspicious check without an open report (GF22-A1), no release of a withheld image over the CLI
// (GF22-A2), new values of vorlage_grund raw (GF22-A4). Synthetic ids and addresses only.
import { describe, expect, test } from "bun:test";

import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import { createK8ToolSets } from "../src/tools/event-plan/tool-sets.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const area = "33333333-3333-4333-8333-333333333333";
const post = "66666666-6666-4666-8666-666666666666";
const report1 = "88888888-8888-4888-8888-888888888881";
const subject = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const context = { club_id: club, subject_id: subject, request_id: "synthetic" } as Args[3];

const FEED = "cai.event.36.feed_list_post_moderation_approve_reject" as const;
const MODERATION = `/event-feed/${event}/moderation`;
const STAND_1 = "2027-06-13T10:00:00Z";
const IMAGE = "https://files.example/bild.jpg?signatur=synthetisch";
const THUMB = "https://files.example/klein.jpg?signatur=synthetisch";

const HINT = {
  write: "Bild im Planer ansehen",
  reported: "Bild gemeldet, im Planer ansehen",
  suspicious: "Bild auffällig, im Planer ansehen",
  unchecked: "Bild nicht geprüft, im Planer ansehen",
  noResult: "Bild ohne Prüfergebnis, im Planer ansehen",
  withheld: "Bild zurückgehalten, im Planer ansehen",
} as const;

const reportRow = (over: Record<string, unknown> = {}) => ({
  id: report1, grund: "sonstiges", begruendung: "Synthetische Meldung.", betroffen: null, sperrt: true, angemeldet: false,
  created_at: "2027-06-13T11:00:00Z", entscheidung: null, entscheidung_begruendung: null, entschieden_at: null, ...over,
});
/** A released image row (§ 1 Nr. 1): unsuspicious, both blocking fields false, no open report, not hidden. */
const imageRow = (over: Record<string, unknown> = {}) => ({
  id: post, body: "Synthetischer Moment", author_name: "Gast Muster", posted_as_club_id: null,
  image_url: IMAGE, thumb_url: THUMB, media_type: "image", hat_bild: true, moderation_status: "pending", hidden_by_admin: false,
  flagged_for_review: false, reported_count: 0, created_at: "2027-06-13T10:00:00Z", published_at: null,
  pruefung: "unauffaellig", vorlage_grund: "wartet_auf_team", ort_area_id: area, ort_herkunft: "qr",
  leinwand_wunsch: true, leinwand: false, personen: "keine", meldung_offen: false, vorlaeufig_verborgen: false,
  freigabe_stand: STAND_1, meldungen: [], ...over,
});
const textRow = (over: Record<string, unknown> = {}) => imageRow({ image_url: null, thumb_url: null, media_type: "text", hat_bild: false, ...over });

interface Fake { client: Args[4]; requests: any[]; rows: any[] }
function fake(rows: any[]): Fake {
  const state: Fake = { client: null as never, requests: [], rows };
  state.client = {
    request: async (r: any) => {
      state.requests.push(r);
      const key = `${r.method} ${r.path}`;
      if (key === `GET /events/${event}`) return { id: event, club_id: club, title: "Testfest", parent_event_id: null, feature_profile: {} };
      if (key === `GET ${MODERATION}`) return state.rows;
      if (key === `GET /events/areas/by-event/${event}`) return [{ id: area, name: "Festzelt" }];
      if (r.method === "POST" && /\/event-feed\/posts\/[^/]+\/(approve|leinwand|reject)$/u.test(r.path)) {
        const current = state.rows.find((row) => r.path.includes(row.id));
        if (r.body?.freigabe_stand !== undefined && r.body.freigabe_stand !== current?.freigabe_stand) {
          throw createConnectorError({ code: "CONFLICT", message: "x", request_id: "synthetic", retryable: false, detail: "neu_pruefen" });
        }
        const status = r.path.endsWith("/reject") ? "rejected" : "approved";
        return { ...current, moderation_status: status, leinwand: r.body?.leinwand ?? current?.leinwand };
      }
      if (r.method === "POST" && r.path.endsWith("/entscheidung")) return { report_ids: [report1], entscheidung: r.body.entscheidung, meldung_offen: false, vorlaeufig_verborgen: false, hidden_by_admin: r.body.entscheidung === "entfernt" };
      if (key === `POST /public/event-feed/${event}/posts`) return state.rows[0];
      throw new Error(`unexpected ${key}`);
    },
  } as unknown as Args[4];
  return state;
}
const input = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[FEED].input.parse({ club_id: club, ...raw }) as Args[2];
const writes = (f: Fake) => f.requests.filter((r) => r.method === "POST" || r.method === "PUT" || r.method === "PATCH");
const moderation = async (row: Record<string, unknown>) => {
  const f = fake([row]);
  const result = await executeK8Operation(FEED, "moderation", input({ operation: "moderation", event_id: event }), context, f.client) as any[];
  expect(K8_ACTION_SCHEMAS[FEED].output.safeParse(result).success).toBe(true);
  return result[0];
};

const capability = {
  subject_id: subject, member_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", club_id: club, department_ids: [], permissions: { manage_events: true },
  sources: [], capability_version: "E".repeat(43), generated_at: "2026-12-12T12:00:00.000Z", observed_at: "2026-12-12T12:00:00.000Z", expires_at: "2099-12-12T12:05:00.000Z",
} as any;
const toolContext = {
  request_id: "11111111-1111-4111-8111-111111111111", surface: "mcp", provider: "anthropic", subject_id: subject,
  oauth_grant_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", club_id: club, department_id: null, scopes: ["event.write", "event.read"],
  capability_version: "E".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
} as any;
/**
 * The tool set as the runtime runs it. `stored` stands for the runtime's record of a finished write
 * (domain-runtime.ts): a repeat of the same call gets the stored answer back without a new write.
 */
function toolSet(f: Fake, stored?: Map<string, unknown>) {
  return createK8ToolSets({
    client: f.client,
    write_safety: {
      async execute(request: any, mutation: () => Promise<any>) {
        if (!stored) return mutation();
        const key = JSON.stringify({ action: request.definition.action_id, input: request.input });
        if (stored.has(key)) return structuredClone(stored.get(key));
        const answer = await mutation();
        stored.set(key, structuredClone(answer));
        return answer;
      },
    } as any,
  }).event;
}
const call = (set: ReturnType<typeof toolSet>, raw: Record<string, unknown>, confirmation?: any) =>
  set.execute({ action_id: FEED as never, input: { club_id: club, ...raw, ...(confirmation ? { confirmation } : {}) }, context: toolContext, capability_snapshot: capability });
const confirmationOf = (answer: any) => ({ preview_id: answer.result.preview.preview_id, confirmation_token: answer.result.preview.confirmation_token });
const noAddress = (value: unknown) => {
  const text = JSON.stringify(value);
  expect(text).not.toContain("files.example");
};

describe("guest-feed v2.2 § 1 Nr. 1, 2, 4: moderation gives an address only for a released row", () => {
  test("unsuspicious, both blocking fields false, no reports: address there, no notice", async () => {
    const row = await moderation(imageRow());
    expect(row).toMatchObject({ image_url: IMAGE, thumb_url: THUMB, bild_hinweis: null });
  });

  test("all reports decided with bleibt: address there; a service without thumb_url is no failure", async () => {
    const row = await moderation(imageRow({ thumb_url: undefined, meldungen: [reportRow({ entscheidung: "bleibt" }), reportRow({ id: "88888888-8888-4888-8888-888888888882", entscheidung: "bleibt" })] }));
    expect(row).toMatchObject({ image_url: IMAGE, thumb_url: null, bild_hinweis: null });
  });

  for (const field of ["meldung_offen", "vorlaeufig_verborgen"] as const) {
    for (const [label, value] of [["true", true], ["missing", undefined], ["null", null], ["text false", "false"]] as const) {
      test(`${field} ${label}: no address, ${value === true ? "reported" : "withheld"}`, async () => {
        const row = await moderation(imageRow({ [field]: value }));
        expect(row.image_url).toBeNull();
        expect(row.thumb_url).toBeNull();
        expect(row.bild_hinweis).toBe(value === true ? HINT.reported : HINT.withheld);
        noAddress(row);
      });
    }
  }

  test("a report without a decision while both blocking fields are false (a repeated report): reported", async () => {
    const row = await moderation(imageRow({ meldungen: [reportRow({ sperrt: false })] }));
    expect(row).toMatchObject({ image_url: null, thumb_url: null, bild_hinweis: HINT.reported });
  });

  test("meldungen missing: withheld", async () => {
    const row = await moderation(imageRow({ meldungen: undefined }));
    expect(row).toMatchObject({ image_url: null, thumb_url: null, bild_hinweis: HINT.withheld });
  });

  const checks: Array<[string, unknown, string]> = [
    ["auffaellig", "auffaellig", HINT.suspicious],
    ["nicht_geprueft", "nicht_geprueft", HINT.unchecked],
    ["null (check running or old post)", null, HINT.noResult],
    ["missing", undefined, HINT.noResult],
    ["unknown word", "x", HINT.noResult],
    ["not a text", true, HINT.noResult],
  ];
  for (const [label, value, hint] of checks) {
    test(`pruefung ${label}: no address, notice "${hint}"`, async () => {
      const row = await moderation(imageRow({ pruefung: value }));
      expect(row).toMatchObject({ image_url: null, thumb_url: null, bild_hinweis: hint });
      noAddress(row);
    });
  }

  test("pruefung stays raw (GF21-A5)", async () => {
    expect((await moderation(imageRow({ pruefung: "x" }))).pruefung).toBe("x");
  });

  test("a text moment without image and nicht_geprueft: no notice", async () => {
    expect((await moderation(textRow({ pruefung: "nicht_geprueft" }))).bild_hinweis).toBeNull();
  });

  test("decisions entfernt, blank or unknown, and hidden_by_admin: not released, no address", async () => {
    for (const over of [
      { meldungen: [reportRow({ entscheidung: "entfernt" })] },
      { meldungen: [reportRow({ entscheidung: " " })] },
      { meldungen: [reportRow({ entscheidung: "x" })] },
      { hidden_by_admin: true },
    ]) {
      const row = await moderation(imageRow(over));
      expect(row.image_url).toBeNull();
      expect(row.thumb_url).toBeNull();
      expect(typeof row.bild_hinweis).toBe("string");
      noAddress(row);
    }
  });

  test("an image attachment without a resolvable address (hat_bild true, no url, media_type empty): notice", async () => {
    const row = await moderation(imageRow({ image_url: null, thumb_url: null, media_type: "", pruefung: "nicht_geprueft" }));
    expect(row.bild_hinweis).toBe(HINT.unchecked);
  });

  test("an older service without hat_bild: the image is recognised as in v2.1", async () => {
    const row = await moderation(imageRow({ hat_bild: undefined, pruefung: "nicht_geprueft" }));
    expect(row).toMatchObject({ image_url: null, bild_hinweis: HINT.unchecked });
    const text = await moderation(textRow({ hat_bild: undefined, pruefung: "nicht_geprueft" }));
    expect(text.bild_hinweis).toBeNull();
  });

  test("new values of vorlage_grund are given raw (GF22-A4)", async () => {
    expect((await moderation(imageRow({ vorlage_grund: "notbremse" }))).vorlage_grund).toBe("notbremse");
    expect((await moderation(imageRow({ vorlage_grund: "wartet_auf_team" }))).vorlage_grund).toBe("wartet_auf_team");
  });
});

describe("guest-feed v2.2 § 1 Nr. 3: write answers never carry an address", () => {
  test("approve, reject and leinwand of a released row: no address, notice for the planner", async () => {
    for (const [operation, extra] of [["approve", {}], ["reject", {}], ["leinwand", { leinwand: false }]] as const) {
      const f = fake([imageRow()]);
      const answer = await executeK8Operation(FEED, operation, input({ operation, event_id: event, post_id: post, ...extra }), context, f.client) as any;
      expect(K8_ACTION_SCHEMAS[FEED].output.safeParse(answer).success).toBe(true);
      expect(answer).toMatchObject({ image_url: null, thumb_url: null, bild_hinweis: HINT.write });
      noAddress(answer);
    }
  });

  test("a text moment: the write answer has no notice", async () => {
    const f = fake([textRow()]);
    const answer = await executeK8Operation(FEED, "reject", input({ operation: "reject", event_id: event, post_id: post }), context, f.client) as any;
    expect(answer.bild_hinweis).toBeNull();
  });

  test("leinwand false, then a report, then the same call again: one write, both answers without address", async () => {
    const f = fake([imageRow({ leinwand: true })]);
    const set = toolSet(f, new Map());
    const raw = { operation: "leinwand", event_id: event, post_id: post, leinwand: false };
    const first = await call(set, raw);
    f.rows[0] = imageRow({ leinwand: false, meldung_offen: true, meldungen: [reportRow()] });
    const second = await call(set, raw);
    expect(writes(f)).toHaveLength(1);
    for (const answer of [first, second]) {
      expect(answer.status).toBe("completed");
      noAddress(answer);
    }
  });
});

describe("guest-feed v2.2 § 1 Nr. 5 (GF22-A2): no release of a withheld image over the CLI", () => {
  const stops: Array<[string, Record<string, unknown>, string]> = [
    ["reported", { meldung_offen: true, meldungen: [reportRow()] }, "Das Bild ist gemeldet."],
    ["nicht_geprueft", { pruefung: "nicht_geprueft" }, "Das Bild wurde nicht als unauffällig geprüft."],
    ["auffaellig", { pruefung: "auffaellig" }, "Das Bild wurde nicht als unauffällig geprüft."],
    ["check running", { pruefung: null }, "Das Bild wurde nicht als unauffällig geprüft."],
    ["no persons", { personen: null }, "Zum Bild fehlt die Angabe zu Personen."],
    ["unknown persons", { personen: "x" }, "Zum Bild fehlt die Angabe zu Personen."],
    ["decision entfernt", { meldungen: [reportRow({ entscheidung: "entfernt" })] }, "Bitte im Planer ansehen und dort entscheiden."],
    ["blank decision", { meldungen: [reportRow({ entscheidung: " " })] }, "Bitte im Planer ansehen und dort entscheiden."],
    ["unknown decision", { meldungen: [reportRow({ entscheidung: "x" })] }, "Bitte im Planer ansehen und dort entscheiden."],
    ["hidden by admin", { hidden_by_admin: true }, "Bitte im Planer ansehen und dort entscheiden."],
    ["attachment without address", { image_url: null, thumb_url: null, media_type: "", pruefung: "nicht_geprueft" }, "Das Bild wurde nicht als unauffällig geprüft."],
  ];
  for (const [label, over, sentence] of stops) {
    for (const [operation, extra] of [["approve", {}], ["leinwand", { leinwand: true }]] as const) {
      test(`${operation}${operation === "leinwand" ? " true" : ""}, ${label}: stops before preview and write`, async () => {
        const f = fake([imageRow(over)]);
        const raw = { operation, event_id: event, post_id: post, ...extra };
        await expect(call(toolSet(f), raw)).rejects.toMatchObject({ code: "VALIDATION_FAILED", detail: "bild_im_planer_pruefen" });
        await expect(executeK8Operation(FEED, operation, input(raw), context, f.client)).rejects.toMatchObject({ code: "VALIDATION_FAILED", detail: "bild_im_planer_pruefen" });
        try {
          await executeK8Operation(FEED, operation, input(raw), context, f.client);
        } catch (error) {
          expect(String((error as Error).message)).toContain(sentence);
          expect(String((error as Error).message)).toContain("Bitte im Planer ansehen und dort entscheiden.");
        }
        expect(writes(f)).toHaveLength(0);
      });
    }
  }

  test("report_decide bleibt on a post with image stops, also when unsuspicious and for a repeated report", async () => {
    for (const over of [{ meldung_offen: true, meldungen: [reportRow()] }, { meldungen: [reportRow({ sperrt: false })] }]) {
      const f = fake([imageRow(over)]);
      const raw = { operation: "report_decide", event_id: event, report_id: report1, entscheidung: "bleibt", begruendung: "Trifft nicht zu." };
      await expect(call(toolSet(f), raw)).rejects.toMatchObject({ code: "VALIDATION_FAILED", detail: "bild_im_planer_pruefen" });
      await expect(executeK8Operation(FEED, "report_decide", input(raw), context, f.client)).rejects.toMatchObject({ detail: "bild_im_planer_pruefen" });
      expect(writes(f)).toHaveLength(0);
    }
  });

  test("the preview of a released row, a report comes in before the confirmation: the confirmation stops, no write", async () => {
    const f = fake([imageRow()]);
    const set = toolSet(f);
    const raw = { operation: "approve", event_id: event, post_id: post };
    const first = await call(set, raw);
    expect(first.status).toBe("confirmation_required");
    noAddress(first);
    f.rows[0] = imageRow({ meldungen: [reportRow({ sperrt: false })] });
    await expect(call(set, raw, confirmationOf(first))).rejects.toMatchObject({ code: "VALIDATION_FAILED", detail: "bild_im_planer_pruefen" });
    expect(writes(f)).toHaveLength(0);
  });

  test("a released image with persons: preview and confirmation go through, the answer has no address", async () => {
    const f = fake([imageRow({ personen: "einverstanden" })]);
    const set = toolSet(f);
    const raw = { operation: "approve", event_id: event, post_id: post };
    const first = await call(set, raw);
    const second = await call(set, raw, confirmationOf(first));
    expect(second.status).toBe("completed");
    expect(writes(f)).toHaveLength(1);
    noAddress(second);
  });

  test("reject, leinwand false and report_decide entfernt on a withheld image are written as in v2.1", async () => {
    const withheld = imageRow({ pruefung: "nicht_geprueft", meldung_offen: true, meldungen: [reportRow()] });
    for (const raw of [
      { operation: "reject", event_id: event, post_id: post },
      { operation: "leinwand", event_id: event, post_id: post, leinwand: false },
    ]) {
      const f = fake([withheld]);
      const answer = await call(toolSet(f), raw);
      expect(answer.status).toBe("completed");
      expect(writes(f)).toHaveLength(1);
      noAddress(answer);
    }
    const f = fake([withheld]);
    const set = toolSet(f);
    const raw = { operation: "report_decide", event_id: event, report_id: report1, entscheidung: "entfernt", begruendung: "Entfernt." };
    const first = await call(set, raw);
    expect(first.status).toBe("confirmation_required");
    noAddress(first);
    const second = await call(set, raw, confirmationOf(first));
    expect(second.status).toBe("completed");
    expect(writes(f)).toHaveLength(1);
  });

  test("approve of a text moment with nicht_geprueft goes on as in v2.1", async () => {
    const f = fake([textRow({ pruefung: "nicht_geprueft", personen: null })]);
    const set = toolSet(f);
    const raw = { operation: "approve", event_id: event, post_id: post };
    const first = await call(set, raw);
    expect(first.status).toBe("confirmation_required");
    const second = await call(set, raw, confirmationOf(first));
    expect(second.status).toBe("completed");
    expect(writes(f)).toHaveLength(1);
  });

  test("the reason has its sentence in both languages", () => {
    expect(publicReasonSentence("VALIDATION_FAILED", "bild_im_planer_pruefen", "de")).toContain("Bitte im Planer ansehen und dort entscheiden.");
    expect(publicReasonSentence("VALIDATION_FAILED", "bild_im_planer_pruefen", "en")).not.toBeNull();
  });
});

describe("guest-feed v2.2 § 1 Nr. 6: public lists and own posts unchanged", () => {
  test("list keeps the address of a public moment", async () => {
    const f = fake([]);
    const base = f.client as any;
    f.client = { request: async (r: any) => r.path === `/public/event-feed/${event}` ? [{ id: post, body: "x", image_url: IMAGE, media_type: "image", created_at: "2027-06-13T10:00:00Z", reaction_count: 0 }] : base.request(r) } as any;
    const result = await executeK8Operation(FEED, "list", input({ operation: "list", event_id: event }), context, f.client) as any[];
    expect(result[0].image_url).toBe(IMAGE);
  });

  test("post passes on the service's answer: pending without address, approved with address", async () => {
    for (const [status, url] of [["pending", null], ["approved", IMAGE]] as const) {
      const f = fake([{ id: post, body: "x", image_url: url, media_type: "image", created_at: "2027-06-13T10:00:00Z", reaction_count: 0, moderation_status: status, awaiting_approval: status === "pending" }]);
      const result = await executeK8Operation(FEED, "post", input({ operation: "post", event_id: event, post: { body: "x", image_file_id: "77777777-7777-4777-8777-777777777777" } }), context, f.client) as any;
      expect(result.image_url).toBe(url);
      expect(result.moderation_status).toBe(status);
    }
  });
});
