// Contract fussball-core v1 (section 6): football presets and settings, goals in results, the table rows, customer sentences.
import { describe, expect, test } from "bun:test";

import { createConnectorError, type RequestContext } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";
import { K9_ACTION_SCHEMAS } from "../src/tools/meeting-tournament/schemas.ts";
import { executeK9Operation } from "../src/tools/meeting-tournament/handlers.ts";

const tournament = K9_ACTION_SCHEMAS["cai.turnier.03.tournament"];
const matches = K9_ACTION_SCHEMAS["cai.turnier.15.matches"];
const play = K9_ACTION_SCHEMAS["cai.turnier.12.play"];
const T = "11111111-1111-4111-8111-111111111111";
const M = "33333333-3333-4333-8333-333333333333";
const club_id = "22222222-2222-4222-8222-222222222222";
const context = { request_id: T, surface: "cli", provider: null, subject_id: M, oauth_grant_id: M, club_id, department_id: null, scopes: ["club.read"],
  capability_version: null, locale: "de-DE", timezone: "Europe/Berlin" } as RequestContext;

describe("fussball-core v1", () => {
  test("presets and settings", () => {
    const create = { club_id, operation: "create", title: "Sportfest", preset: "fussball_turnier" };
    expect(tournament.input.safeParse(create).success).toBe(true);
    const full = { points: { win: 3, draw: 1, loss: 0 }, ranking: ["points", "head_to_head", "goal_difference"], knockout_tiebreak: "extra_time_penalties", walkover_score: [3, 0], groups: { count: 2, advance: 2 } };
    expect(tournament.input.safeParse({ ...create, settings: full }).success).toBe(true);
    for (const bad of [{ ranking: ["sets_diff"] }, { points: { win: 9 } }, { knockout_tiebreak: "golden_goal" }]) {  // groups.ranking is a tennis setting; the service refuses it for football
      expect(tournament.input.safeParse({ ...create, settings: bad }).success).toBe(false);
    }
    const shown = tournament.output.parse({ id: T, sport: "football", settings: full }) as { settings: Record<string, unknown> };
    expect(shown.settings).toMatchObject({ points: { win: 3 }, knockout_tiebreak: "extra_time_penalties", walkover_score: [3, 0] });
  });

  test("results with goals, extra time and penalties are sent as given", async () => {
    const body = { club_id, operation: "set", match_id: M, goals: { home: 1, away: 1 }, penalties: { home: 5, away: 4 }, winner: "home", confirm: true };
    expect(matches.input.safeParse(body).success).toBe(true);
    expect(matches.input.safeParse({ ...body, goals: { home: "1", away: 1 } }).success).toBe(false);
    expect(play.input.safeParse({ club_id, operation: "match_set", match_id: M, goals: { home: 2, away: 2 } }).success).toBe(true);
    const sent: { body?: unknown }[] = [];
    const client = { request: async (r: { body?: unknown }) => { sent.push(r); return {}; } } as never;
    await executeK9Operation("cai.turnier.15.matches", "set", body, context, client);
    expect(sent[0]!.body).toEqual({ goals: { home: 1, away: 1 }, penalties: { home: 5, away: 4 }, winner: "home", confirm: true });
    const shown = matches.output.parse({ tournament_id: T, matches: [{ id: M, result: { type: "played", winner: "home", goals: { home: 1, away: 1 }, penalties: { home: 5, away: 4 } }, totals: { home: { goals: 1 }, away: { goals: 1 } } }] }) as { matches: Record<string, unknown>[] };
    expect(shown.matches[0]).toMatchObject({ result: { penalties: { home: 5 } }, totals: { home: { goals: 1 } } });
    const evaluate = K9_ACTION_SCHEMAS["cai.turnier.09.evaluate"];
    expect((evaluate.output.parse({ rows: [{ entry_id: M, rank: 1, points: 7, wins: 2, draws: 1, goals_for: 6, goals_against: 2 }] }) as { rows: Record<string, unknown>[] }).rows[0]).toMatchObject({ goals_for: 6, goals_against: 2 });
  });

  test("group tables keep draws, goals and points", () => {
    const row = { rank: 1, entry_id: M, name: "FC", played: 4, wins: 3, draws: 1, losses: 0, goals_for: 7, goals_against: 4, points: 10 };
    const shown = matches.output.parse({ tournament_id: T, complete: true, groups: [{ name: "A", table: [row] }] }) as { groups: { table: Record<string, unknown>[] }[] };
    expect(shown.groups[0]!.table[0]).toEqual(row);
  });

  test("result sentences", () => {
    const reason = (detail: string) => (publicToolError(context, "https://mcp.comvenio.app",
      createConnectorError({ code: "VALIDATION_FAILED", message: "intern", request_id: T, retryable: false, detail }), "write").structuredContent as { detail?: string }).detail ?? null;
    expect(reason("result_invalid (reason: penalties_missing)")).toBe("Bei Gleichstand im K.-o. braucht es das Elfmeterschießen (penalties).");
    expect(reason("result_invalid (reason: goals)")).toBe("Tore sind ganze Zahlen von 0 bis 99, je home und away.");
    expect(reason("settings_invalid (t2_setting: knockout_tiebreak)")).toBe("Die Einstellung knockout_tiebreak ist ungültig.");
  });
});
