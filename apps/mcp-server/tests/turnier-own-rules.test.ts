// Contract turnier-ansicht v7 §1.4: hidden Watten games carry the rules of the own game.
import { describe, expect, test } from "bun:test";

import { K9_ACTION_SCHEMAS } from "../src/tools/meeting-tournament/schemas.ts";

const games = K9_ACTION_SCHEMAS["cai.turnier.07.games"];
const ID = "11111111-1111-4111-8111-111111111111";
const RULES = {
  games_per_match: 4, target_points: 15, tense_at: 13, penalty_rule_break: 2, penalty_tense: 3,
  tense_bid_rule: "game_lost", overbid_rule: "reject", tense_penalty_hand: "played", overbid_game_value: "bid",
};
const answer = (row: Record<string, unknown>) => ({ tournament_id: ID, current_round: 1, pairings_missing: false, games: [row] });

describe("turnier-ansicht v7 own rules", () => {
  test("all nine rule values of an own game pass unchanged", () => {
    const out = games.output.parse(answer({ id: ID, table_no: 1, is_bye: false, rules: RULES })) as { games: { rules: unknown }[] };
    expect(out.games[0]!.rules).toEqual(RULES);
  });

  test("values that are not rules of the own game are dropped", () => {
    const out = games.output.parse(answer({ id: ID, table_no: 1, rules: { ...RULES, bye_result: { wins: 2, points: 30 }, prizes: [50] } })) as { games: { rules: Record<string, unknown> }[] };
    expect(out.games[0]!.rules).toEqual(RULES);
  });

  test("a row without rules stays valid", () => {
    const out = games.output.parse(answer({ id: ID, table_no: 2, is_bye: true })) as { games: Record<string, unknown>[] };
    expect("rules" in out.games[0]!).toBe(false);
  });
});
