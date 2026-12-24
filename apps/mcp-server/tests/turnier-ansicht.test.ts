// Contract turnier-ansicht v1: series and tournament view settings, objection, anonymising, the view action, customer sentences.
import { describe, expect, test } from "bun:test";

import { createConnectorError, type RequestContext } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";
import { K9_ACTION_DEFINITIONS } from "../src/tools/meeting-tournament/definitions.ts";
import { executeK9Operation } from "../src/tools/meeting-tournament/handlers.ts";
import { K9_ACTION_SCHEMAS } from "../src/tools/meeting-tournament/schemas.ts";

const T = "11111111-1111-4111-8111-111111111111";
const S = "44444444-4444-4444-8444-444444444444";
const M = "33333333-3333-4333-8333-333333333333";
const club_id = "22222222-2222-4222-8222-222222222222";
const context = { request_id: T, surface: "cli", provider: null, subject_id: M, oauth_grant_id: M, club_id, department_id: null, scopes: ["club.read"],
  capability_version: null, locale: "de-DE", timezone: "Europe/Berlin" } as RequestContext;

type Sent = { method?: string; path?: string; body?: unknown; query?: unknown };
const recorder = () => {
  const sent: Sent[] = [];
  return { sent, client: { request: async (r: Sent) => { sent.push(r); return {}; } } as never };
};

describe("turnier-ansicht v4", () => {
  const view = K9_ACTION_SCHEMAS["cai.turnier.16.view"].output;
  const side = { start_no: 7, label: "Start 7" };
  const plan = { queue_pos: 2, planned_at: "2026-12-19T09:35:00Z", expected_at: "2026-12-19T09:45:00Z", delay_minutes: 10 };
  test("public switches are independent, with neither internal keys nor reconstructed values", () => {
    for (const stats of [false, true]) for (const showPlan of [false, true]) {
      const row = { ...side, rank: 1, reached: "final", ...(stats ? { played: 2, wins: 2, draws: 0, losses: 0, goals_for: 4, goals_against: 2, points: 3, prev_rank: null } : {}) };
      const match = { ref: "b-main-2", stage: "final", phase: "knockout", place: showPlan ? "A" : null, starts_at: null,
        ...(showPlan ? plan : {}), home: side, live: { regular: { home: 0, away: 0 }, period: "half_time", at: plan.planned_at } };
      const field = { key: "main", ranking: ["points", "lot"], group_placement: "shared", standings: [row], matches: [match] };
      const raw = { ...field, id: M, standings: [{ ...row, entry_id: M, prize: 2 }], matches: [{ ...match, live_run: 1,
        live: { ...match.live, run: 1, version: 3 }, home: { ...side, name: "private" } }] };
      expect(view.parse({ core: { competitions: [raw] } })).toEqual({ core: { competitions: [field] } });
    }
  });

  test("tennis aliases, rank ranges and tied podium survive without special result reasons", () => {
    const standings = [1, 1, 3, 3, 5, 5, 7].map((rank, i) => ({ start_no: i + 1, rank, rank_to: rank === 7 ? 7 : rank + 1, reached: "group", points: null }));
    const table = [{ ...side, games_for: 11, games_against: 10, games_won: 11, games_lost: 10, points: null, won: 1, wins: 1 }];
    const podium = standings.slice(0, 4).map(({ start_no, rank, rank_to, reached }) => ({ start_no, rank, rank_to, reached }));
    const field = { standings, groups: [{ name: "A", table }], podium, placement_ranking: ["group_rank", "lot"] };
    const result = { outcome: "awarded", winner: "home" };
    expect(view.parse({ core: { competitions: [{ ...field, matches: [{ result: { ...result, reason: "private" } }] }] } }))
      .toEqual({ core: { competitions: [{ ...field, matches: [{ result }] }] } });
  });

  test("rotating doubles retain start numbers, partner order and sit-out rule", () => {
    const field = { sit_out_score: "average", ranking: ["points"], standings: [{ ...side, games_won: 3, games_lost: 3, points: 1 }],
      matches: [3, 2].map(start_no => ({ stage: "schleiferl", home: [side, { start_no }] })) };
    expect(view.parse({ core: { competitions: [field] } })).toEqual({ core: { competitions: [field] } });
  });
});

describe("turnier-ansicht v1", () => {
  test("series update sends version and the changes", async () => {
    const series = K9_ACTION_SCHEMAS["cai.turnier.02.series"];
    const body = { club_id, operation: "update", series_id: S, version: 3, changes: { visibility: "public", names_retention: { winners: null, others: 2 }, slug: "preiswatten", appearance: "sport" } };
    expect(series.input.safeParse(body).success).toBe(true);
    for (const bad of [{ visibility: "alle" }, { slug: "Preiswatten" }, { names_retention: { others: 21 } }, { colour: "rot" }]) {
      expect(series.input.safeParse({ ...body, changes: bad }).success).toBe(false);
    }
    const { sent, client } = recorder();
    await executeK9Operation("cai.turnier.02.series", "update", body, context, client);
    expect(sent[0]).toMatchObject({ method: "PATCH", path: `/v2/series/${S}` });
    expect(sent[0]!.body).toEqual({ visibility: "public", names_retention: { winners: null, others: 2 }, slug: "preiswatten", appearance: "sport", version: 3 });
    const shown = series.output.parse({ id: S, visibility: "public", slug: "preiswatten", version: 4, anonymize_due: [T] }) as Record<string, unknown>;
    expect(shown).toMatchObject({ visibility: "public", version: 4, anonymize_due: [T] });
  });

  test("tournament view fields, anonymize and entries with informed", async () => {
    const tournament = K9_ACTION_SCHEMAS["cai.turnier.03.tournament"];
    const update = { club_id, operation: "update", tournament_id: T, changes: { visibility: "members", public_names: "names", names_informed: true, video: { provider: "youtube", id: "dQw4w9WgXcQ" } } };
    expect(tournament.input.safeParse(update).success).toBe(true);
    expect(tournament.input.safeParse({ ...update, changes: { video: { provider: "youtube", id: "https://youtu.be/x" } } }).success).toBe(false);
    expect(K9_ACTION_DEFINITIONS["cai.turnier.03.tournament"].operations.anonymize!.risk_class).toBe("critical_write");
    const { sent, client } = recorder();
    await executeK9Operation("cai.turnier.03.tournament", "anonymize", { club_id, operation: "anonymize", tournament_id: T, confirm_title: "VM 2025" }, context, client);
    expect(sent[0]).toMatchObject({ method: "POST", path: `/v2/tournaments/${T}/anonymize`, body: { confirm_title: "VM 2025" } });
    const entries = K9_ACTION_SCHEMAS["cai.turnier.04.entries"];
    const add = { club_id, operation: "add", tournament_id: T, entries: [{ name: "Gast / Gast" }], informed: true };
    expect(entries.input.safeParse(add).success).toBe(true);
    await executeK9Operation("cai.turnier.04.entries", "add", entries.input.parse(add) as never, context, client);
    expect(sent[1]!.body).toMatchObject({ informed: true });
    expect(entries.input.safeParse({ club_id, operation: "update", tournament_id: T, entry_id: M, changes: { hidden_by_manager: true } }).success).toBe(true);
    const shown = tournament.output.parse({ id: T, visibility: "public", public_names: "names", edition: "2026", finished_at: null, anonymized_at: null }) as Record<string, unknown>;
    expect(shown).toMatchObject({ visibility: "public", edition: "2026" });
  });

  test("own objection", async () => {
    const registration = K9_ACTION_SCHEMAS["cai.turnier.11.registration"];
    expect(registration.input.safeParse({ club_id, operation: "hide_name", tournament_id: T, hide: true }).success).toBe(true);
    const { sent, client } = recorder();
    await executeK9Operation("cai.turnier.11.registration", "hide_name", { club_id, operation: "hide_name", tournament_id: T, hide: true }, context, client);
    expect(sent[0]).toMatchObject({ method: "POST", path: `/v2/tournaments/${T}/register/hide-name`, body: { hide: true } });
    const shown = registration.output.parse({ entries: [{ entry_id: M, hide_name: true }], mine: true, visibility: "public", public_names: "names" }) as Record<string, unknown>;
    expect(shown).toEqual({ entries: [{ entry_id: M, hide_name: true }], mine: true, visibility: "public", public_names: "names" });
  });

  test("the view action reads with the caller's token and keeps only labels", async () => {
    const view = K9_ACTION_SCHEMAS["cai.turnier.16.view"];
    const ops = K9_ACTION_DEFINITIONS["cai.turnier.16.view"].operations;
    // turnier-mitmachen v1 added player_card (read), react and tip (writes of the person itself).
    // turnier-ansicht v2, v3 added the rest; turnier-hub-view.contract.test.ts covers it.
    expect(Object.keys(ops).sort()).toEqual(["cheer", "chronicle", "club_tournaments", "games", "head_to_head", "match", "player_card", "rankings", "rankings_objection",
      "react", "resolve", "series", "ticker", "tip", "tournament"]);
    expect(["chronicle", "club_tournaments", "games", "head_to_head", "match", "player_card", "rankings", "resolve", "series", "ticker", "tournament"].every((n) => ops[n]!.risk_class === "read")).toBe(true);
    const { sent, client } = recorder();
    await executeK9Operation("cai.turnier.16.view", "resolve", { club_id, operation: "resolve", slug: "preiswatten", edition: "2026-2" }, context, client);
    await executeK9Operation("cai.turnier.16.view", "ticker", { club_id, operation: "ticker", tournament_id: T, after: 50, limit: 50 }, context, client);
    expect(sent.map((r) => r.path)).toEqual(["/v2/view/resolve/preiswatten/2026-2", `/v2/view/tournaments/${T}/ticker`]);
    expect(view.input.safeParse({ club_id, operation: "resolve", slug: "x" }).success).toBe(false);
    const tournamentView = view.output.parse({
      id: T, phase: "live", core: { kind: "watten", tables: [{ table_no: 2, home: { start_no: 4, label: "Paar 4", members: [{ name: "X" }] }, live: { partie_no: 1, home_points: 7, away_points: 11 } }],
        standings: [{ rank: 1, start_no: 7, label: "Huber / Maier", entry_id: M }] },
    }) as { core: { tables: { home: Record<string, unknown> }[]; standings: Record<string, unknown>[] } };
    expect(tournamentView.core.tables[0]!.home).toEqual({ start_no: 4, label: "Paar 4" });  // nothing beyond the label
    expect(tournamentView.core.standings[0]).toEqual({ rank: 1, start_no: 7, label: "Huber / Maier" });
    const ticker = view.output.parse({ items: [{ seq: 3, kind: "rule_break", data: { rule: "tense_bid", offender: "home", home: { start_no: 4 }, writer_name: "Sepp" } }], last_seq: 3, has_more: false }) as { items: { data: Record<string, unknown> }[] };
    expect(ticker.items[0]!.data).toEqual({ rule: "tense_bid", offender: "home", home: { start_no: 4 } });
  });

  test("customer sentences", () => {
    const reason = (detail: string) => (publicToolError(context, "https://mcp.comvenio.app",
      createConnectorError({ code: "VALIDATION_FAILED", message: "intern", request_id: T, retryable: false, detail }), "write").structuredContent as { detail?: string }).detail ?? null;
    expect(reason("slug_taken")).toContain("Kurzname ist schon vergeben");
    expect(reason("names_not_informed")).toContain("informed: true");
    expect(reason("tournament_anonymized")).toContain("anonymisiert");
    expect(reason("confirm_mismatch")).toContain("confirm_title");
    expect(reason("anonymize_not_available (sport: tennis)")).toBe("Anonymisieren gibt es zurzeit nur für Watten-Turniere.");
    expect(reason("version_conflict (version: 4)")).toContain("aktuelle Fassung 4");
    expect(reason("series_invalid (t2_reason: names_retention)")).toContain("0 bis 20");
    expect(reason("tournament_invalid (t2_reason: video)")).toContain("keine Adresse");
    expect(reason("not_found")).toContain("nicht sichtbar");
  });
});
