// Contract watten-penalty-rules v1: scoresheet entries report rule breaks, settings carry the rules.
import { describe, expect, test } from "bun:test";

import { K9_ACTION_SCHEMAS } from "../src/tools/meeting-tournament/schemas.ts";

const play = K9_ACTION_SCHEMAS["cai.turnier.12.play"];
const sheet = K9_ACTION_SCHEMAS["cai.turnier.10.scoresheet"];
const tournament = K9_ACTION_SCHEMAS["cai.turnier.03.tournament"];
const SHEET = "11111111-1111-4111-8111-111111111111";
const club_id = "22222222-2222-4222-8222-222222222222";

describe("watten-penalty-rules v1", () => {
  test("a rule break is a scoresheet entry with kind violation and rule", () => {
    const entry = { club_id, operation: "sheet_entry", scoresheet_id: SHEET, side: "home", kind: "violation", rule: "tense_bid" };
    expect(play.input.safeParse(entry).success).toBe(true);
    expect(play.input.safeParse({ ...entry, rule: "overbid", points: 7, value_before: 3 }).success).toBe(true);
    expect(sheet.input.safeParse({ ...entry, operation: "entry" }).success).toBe(true);
    expect(play.input.safeParse({ ...entry, rule: "unknown" }).success).toBe(false);
    expect(play.input.safeParse({ ...entry, value_before: 1 }).success).toBe(false);
  });

  test("an ordinary entry still works as before", () => {
    const parsed = play.input.parse({ club_id, operation: "sheet_entry", scoresheet_id: SHEET, side: "away", points: 2 }) as { kind: string };
    expect(parsed.kind).toBe("game");
  });

  test("the four rule settings are accepted when creating and kept in the output", () => {
    const settings = { tense_bid_rule: "penalty", overbid_rule: "game_lost", tense_penalty_hand: "void", overbid_game_value: "before_bid" };
    expect(tournament.input.safeParse({ club_id, operation: "create", title: "Probe", preset: "preiswatten", settings }).success).toBe(true);
    expect(tournament.input.safeParse({ club_id, operation: "create", title: "Probe", preset: "preiswatten", settings: { overbid_rule: "maybe" } }).success).toBe(false);
  });

  test("the answer keeps what was booked and the rule of each entry", () => {
    const answer = {
      id: SHEET, score: { home: 13, away: 10 },
      entries: [{ seq: 6, side: "away", points: 3, kind: "game", note: null, rule: "tense_bid" }],
      violation: { rule: "tense_bid", booked_side: "away", booked_kind: "game", booked_points: 3, hand: null },
    };
    const out = play.output.parse(answer) as typeof answer;
    expect(out.violation).toEqual(answer.violation);
    expect(out.entries[0]!.rule).toBe("tense_bid");
  });
});
