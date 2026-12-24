// Contract tennis-core v1 (section 9): tennis presets and settings, draw and match actions, player operations, customer sentences.
import { describe, expect, test } from "bun:test";

import { createConnectorError, type RequestContext } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";
import { K9_ACTION_DEFINITIONS } from "../src/tools/meeting-tournament/definitions.ts";
import { hasK9OperationHandler } from "../src/tools/meeting-tournament/handlers.ts";
import { K9_ACTION_SCHEMAS } from "../src/tools/meeting-tournament/schemas.ts";

const tournament = K9_ACTION_SCHEMAS["cai.turnier.03.tournament"];
const draw = K9_ACTION_SCHEMAS["cai.turnier.14.tennis_draw"];
const matches = K9_ACTION_SCHEMAS["cai.turnier.15.matches"];
const play = K9_ACTION_SCHEMAS["cai.turnier.12.play"];
const T = "11111111-1111-4111-8111-111111111111";
const M = "33333333-3333-4333-8333-333333333333";
const E = "44444444-4444-4444-8444-444444444444";
const club_id = "22222222-2222-4222-8222-222222222222";

describe("tennis-core v1: presets and settings", () => {
  test("a tennis tournament comes from a tennis preset with tennis settings", () => {
    const create = { club_id, operation: "create", title: "Vereinsmeisterschaft", preset: "tennis_ko" };
    expect(tournament.input.safeParse(create).success).toBe(true);
    expect(tournament.input.safeParse({ ...create, settings: { scoring: { set_games: 4 }, draw: { seeds: 4, byes: "random" }, knockout: { placement: "top4" } } }).success).toBe(true);
    expect(tournament.input.safeParse({ ...create, settings: { scoring: { best_of: 2 } } }).success).toBe(false);
    expect(tournament.input.safeParse({ ...create, settings: { draw: { seeds: "viele" } } }).success).toBe(false);
    // A Watten setting stays a Watten setting; mixing both is refused.
    expect(tournament.input.safeParse({ ...create, preset: "preiswatten", settings: { draw: "random" } }).success).toBe(true);
    expect(tournament.input.safeParse({ ...create, settings: { scoring: { best_of: 3 }, round_count: 3 } }).success).toBe(false);
  });

  test("the answer keeps the tennis settings next to the Watten ones", () => {
    const tennis = { draw: { seeds: "auto", byes: "top_seeds" }, scoring: { best_of: 3, final_set: "match_tiebreak" }, knockout: { third_place: true }, walkover_score: null };
    const shown = tournament.output.parse({ id: T, sport: "tennis", settings: tennis }) as { settings: Record<string, unknown> };
    expect(shown.settings.draw).toEqual({ seeds: "auto", byes: "top_seeds" });
    expect((tournament.output.parse({ id: T, settings: { draw: "random_avoid_repeat" } }) as { settings: { draw: string } }).settings.draw).toBe("random_avoid_repeat");
  });
});

describe("tennis-core v1: draw (cai.turnier.14) and matches (cai.turnier.15)", () => {
  test("routes are exactly the service's", () => {
    const d = K9_ACTION_DEFINITIONS["cai.turnier.14.tennis_draw"].operations;
    expect(Object.keys(d).sort()).toEqual(["bracket", "byes_set", "groups_set", "seeds_list", "seeds_set"]);
    expect(d.seeds_set!.backend_routes[0]).toMatchObject({ method: "PUT", normalized_path_template: "/v2/tournaments/{tournament_id}/seeds" });
    expect(d.byes_set!.backend_routes[0]).toMatchObject({ method: "PUT", normalized_path_template: "/v2/tournaments/{tournament_id}/draw" });
    const m = K9_ACTION_DEFINITIONS["cai.turnier.15.matches"].operations;
    expect(Object.keys(m).sort()).toEqual(["confirm", "groups", "list", "live", "live_read", "patch", "set"]);
    expect(m.live!.required_scopes).toEqual(["event.write"]);
    expect(m.live!.backend_routes.map(r => [r.method, r.normalized_path_template])).toEqual([
      ["PUT", "/v2/matches/{match_id}/live"], ["DELETE", "/v2/matches/{match_id}/live"],
    ]);
    expect(m.set!.backend_routes[0]).toMatchObject({ method: "PUT", normalized_path_template: "/v2/matches/{match_id}/result" });
    const p = K9_ACTION_DEFINITIONS["cai.turnier.12.play"].operations;
    expect(p.match_dispute!.backend_routes[0]).toMatchObject({ method: "POST", normalized_path_template: "/v2/matches/{match_id}/dispute" });
    expect(p.match_set!.permission_policy.owner_or_self_allowed).toBe(true);
    for (const [action, ops] of [["cai.turnier.14.tennis_draw", d], ["cai.turnier.15.matches", m], ["cai.turnier.12.play", p]] as const) {
      for (const name of Object.keys(ops)) expect(hasK9OperationHandler(action, name)).toBe(true);
    }
  });

  test("inputs: seeds, byes, a result in sets, a dispute without club rights", () => {
    expect(draw.input.safeParse({ club_id, operation: "seeds_set", tournament_id: T, seeds: [{ entry_id: E, seed: 1 }] }).success).toBe(true);
    expect(draw.input.safeParse({ club_id, operation: "seeds_set", tournament_id: T, seeds: [{ entry_id: E, seed: 0 }] }).success).toBe(false);
    expect(draw.input.safeParse({ club_id, operation: "byes_set", tournament_id: T, byes: [E] }).success).toBe(true);
    const result = { club_id, operation: "set", match_id: M, winner: "home", sets: [{ home: 6, away: 4 }, { home: 7, away: 6, tiebreak: [7, 5] }], confirm: true };
    expect(matches.input.safeParse(result).success).toBe(true);
    expect(matches.input.safeParse({ ...result, sets: [{ home: 6, away: 4, extra: 1 }] }).success).toBe(false);
    expect(matches.input.safeParse({ club_id, operation: "set", match_id: M, type: "retired", winner: "away", sets: [], retired_at: { home: 3, away: 2 } }).success).toBe(true);
    expect(play.input.safeParse({ club_id, operation: "match_dispute", match_id: M, winner: "away", sets: [{ home: 3, away: 6 }, { home: 2, away: 6 }] }).success).toBe(true);
    expect(play.input.safeParse({ club_id, operation: "match_confirm", match_id: M }).success).toBe(true);
  });

  test("outputs keep placeholders, sets, the dispute and the bracket", () => {
    const match = {
      id: M, match_no: 6, label: "Viertelfinale", home: { entry_id: E, name: "S1", start_no: 1 }, away: { entry_id: null, placeholder: "Sieger Spiel 1" },
      result: { type: "retired", winner: "home", sets: [{ home: 6, away: 4 }, { home: 6, away: 2, completed: "retired" }], retired_at: { set_no: 2, home: 3, away: 2 } },
      status: "disputed", reported_side: "home", dispute: { by_side: "away", result: null, at: "2026-12-06T15:00:00+00:00" },
    };
    const shown = matches.output.parse({ tournament_id: T, matches: [match] }) as { matches: Record<string, unknown>[] };
    expect(shown.matches[0]).toMatchObject({ away: { placeholder: "Sieger Spiel 1" }, status: "disputed", dispute: { by_side: "away" } });
    const played = play.output.parse(match) as Record<string, unknown>;
    expect(played.away).toEqual({ entry_id: null, placeholder: "Sieger Spiel 1" });
    expect((played.result as { sets: unknown[] }).sets).toHaveLength(2);
    const bracket = draw.output.parse({ competition_id: T, rounds: [{ round: 1, label: "Halbfinale", matches: [match] }], third_place: null }) as { rounds: unknown[] };
    expect(bracket.rounds).toHaveLength(1);
    // A Watten result still reads as before in cai.turnier.12.play.
    const watten = play.output.parse({ result: { home: { wins: 3, points: 52 }, away: { wins: 1, points: 40 } } }) as { result: { home: { wins: number } } };
    expect(watten.result.home.wins).toBe(3);
  });
});

describe("tennis-core v1: customer sentences", () => {
  const context = { request_id: T, surface: "cli", provider: null, subject_id: E, oauth_grant_id: M, club_id, department_id: null, scopes: ["club.read"],
    capability_version: null, locale: "de-DE", timezone: "Europe/Berlin" } as RequestContext;
  const reason = (code: "CONFLICT" | "VALIDATION_FAILED" | "PERMISSION_DENIED", detail: string) => (publicToolError(context, "https://mcp.comvenio.app",
    createConnectorError({ code, message: "intern", request_id: T, retryable: false, detail }), "write").structuredContent as { detail?: string }).detail ?? null;
  test("result, dispute and refusal sentences", () => {
    expect(reason("VALIDATION_FAILED", "result_invalid (set_no: 1, reason: set_score)")).toBe("Satz 1: Das ist kein gültiger Satzstand (zum Beispiel 6:4, 7:5 oder 7:6 mit Tiebreak).");
    expect(reason("VALIDATION_FAILED", "result_invalid (reason: winner_mismatch)")).toBe("Der Sieger (winner) passt nicht zu den Sätzen.");
    expect(reason("CONFLICT", "next_match_played (match_no: 9)")).toBe("Das Folgespiel 9 hat schon ein Ergebnis; die Korrektur ginge nur, wenn es dort zurückgenommen wird.");
    expect(reason("CONFLICT", "dispute_not_allowed (reason: own_side)")).toBe("Der eigenen Meldung kann man nicht widersprechen.");
    expect(reason("PERMISSION_DENIED", "result_entry_not_allowed")).toBe("Bei diesem Turnier darfst du dieses Ergebnis nicht eintragen oder bestätigen; das regelt die Turnierleitung (result_entry).");
    expect(reason("VALIDATION_FAILED", "setting_not_available (t2_setting: knockout.consolation)")).toBe("Die Einstellung knockout.consolation kommt mit einer späteren Ausbaustufe des Tennis-Kerns.");
    expect(reason("VALIDATION_FAILED", "settings_invalid (t2_setting: scoring.best_of)")).toBe("Die Einstellung scoring.best_of ist ungültig.");
    expect(reason("VALIDATION_FAILED", "seeds_invalid (expected: 2, t2_reason: count)")).toBe("Die Setzliste ist zu lang: Dieses Feld hat höchstens 2 Gesetzte.");
    // An unknown reason word never reaches the customer as text.
    expect(reason("VALIDATION_FAILED", "result_invalid (reason: <b>x</b>)")).toBeNull();
  });
});

describe("tennis-core v2: single registration, account link, limits, placement matches", () => {
  const registration = K9_ACTION_SCHEMAS["cai.turnier.11.registration"];
  const entries = K9_ACTION_SCHEMAS["cai.turnier.04.entries"];
  test("a single registers alone and the management links an account", () => {
    expect(registration.input.safeParse({ club_id, operation: "register", tournament_id: T, as: "single", display_name: "Anna" }).success).toBe(true);
    const add = { club_id, operation: "add", tournament_id: T, entries: [{ name: "Anna", kind: "single", members: [{ name: "Anna", user_id: E }] }] };
    expect(entries.input.safeParse(add).success).toBe(true);
    expect(entries.input.safeParse({ ...add, entries: [{ name: "Anna", members: [{ name: "Anna", user_id: "x" }] }] }).success).toBe(false);
  });

  test("a long match tiebreak, the open set of a retirement and the filters", () => {
    const long = { club_id, operation: "set", match_id: M, winner: "home", sets: [{ home: 6, away: 3 }, { home: 3, away: 6 }, { home: 100, away: 98, match_tiebreak: true }] };
    expect(matches.input.safeParse(long).success).toBe(true);
    expect(matches.input.safeParse({ ...long, sets: [{ home: 251, away: 0 }] }).success).toBe(false);
    expect(matches.input.safeParse({ club_id, operation: "set", match_id: M, type: "retired", winner: "home", retired_at: { set_no: 1, home: 3, away: 2 } }).success).toBe(true);
    expect(matches.input.safeParse({ club_id, operation: "list", tournament_id: T, bracket: "play_off", phase: "knockout" }).success).toBe(true);
    expect(draw.input.safeParse({ club_id, operation: "bracket", tournament_id: T, bracket: "third_place" }).success).toBe(true);
    const shown = draw.output.parse({ competition_id: T, rounds: [], third_place: null, play_off: [{ id: M, bracket: "play_off", label: "Spiel um Platz 5" }] }) as { play_off: unknown[] };
    expect(shown.play_off).toHaveLength(1);
  });
});

describe("tennis-core v1: standings and summary keep the tennis fields", () => {
  test("shared places, prize and progress pass; the summary counts matches", () => {
    const evaluate = K9_ACTION_SCHEMAS["cai.turnier.09.evaluate"];
    const shown = evaluate.output.parse({ rows: [{ entry_id: E, name: "S9", rank: 9, rank_to: 16, prize: null, competition_id: T }, { entry_id: M, reached_round: 2, out: true }] }) as { rows: Record<string, unknown>[] };
    expect(shown.rows[0]).toMatchObject({ rank: 9, rank_to: 16, prize: null, competition_id: T });
    expect(shown.rows[1]).toMatchObject({ reached_round: 2, out: true });
    const summary = evaluate.output.parse({ tournament_id: T, status: "running", matches: 17, matches_confirmed: 3, matches_disputed: 1, placements: 0 }) as Record<string, unknown>;
    expect(summary).toMatchObject({ matches: 17, matches_confirmed: 3, matches_disputed: 1, placements: 0 });
  });
});

describe("tennis-core v2: an entry without kind", () => {
  test("the CLI sends no kind, the service takes the kind of the competition", () => {
    const parsed = K9_ACTION_SCHEMAS["cai.turnier.04.entries"].input.parse({ club_id, operation: "add", tournament_id: T, entries: [{ name: "Anna" }] }) as { entries: Record<string, unknown>[] };
    expect(parsed.entries[0]?.kind).toBeUndefined();
  });
});

describe("tennis-core v3: groups", () => {
  const context = { request_id: T, surface: "cli", provider: null, subject_id: E, oauth_grant_id: M, club_id, department_id: null, scopes: ["club.read"],
    capability_version: null, locale: "de-DE", timezone: "Europe/Berlin" } as RequestContext;
  const reason = (code: "CONFLICT" | "VALIDATION_FAILED", detail: string) => (publicToolError(context, "https://mcp.comvenio.app",
    createConnectorError({ code, message: "intern", request_id: T, retryable: false, detail }), "write").structuredContent as { detail?: string }).detail ?? null;

  test("group presets, formats and settings", () => {
    const create = { club_id, operation: "create", title: "Sommerliga", preset: "tennis_liga" };
    expect(tournament.input.safeParse(create).success).toBe(true);
    expect(tournament.input.safeParse({ ...create, preset: "tennis_gruppen", settings: { groups: { count: 4, advance: 2, crossover: false, ranking: ["wins", "head_to_head"], allocation: "manual", placement: "per_group" } } }).success).toBe(true);
    expect(tournament.input.safeParse({ ...create, settings: { groups: { count: 17 } } }).success).toBe(false);
    expect(tournament.input.safeParse({ ...create, settings: { groups: { ranking: ["points"] } } }).success).toBe(false);
    expect(tournament.input.safeParse({ ...create, settings: { groups: { allocation: "seeded" } } }).success).toBe(false);
    const shown = tournament.output.parse({ id: T, sport: "tennis", settings: { groups: { count: 2, ranking: "tennis_standard", allocation: "snake" } } }) as { settings: { groups: Record<string, unknown> } };
    expect(shown.settings.groups).toEqual({ count: 2, ranking: "tennis_standard", allocation: "snake" });
  });

  test("routes and inputs: groups by hand, group tables, filters", () => {
    const d = K9_ACTION_DEFINITIONS["cai.turnier.14.tennis_draw"].operations;
    expect(d.groups_set!.backend_routes[0]).toMatchObject({ method: "PUT", normalized_path_template: "/v2/tournaments/{tournament_id}/groups" });
    expect(K9_ACTION_DEFINITIONS["cai.turnier.15.matches"].operations.groups!.backend_routes[0]).toMatchObject({ method: "GET", normalized_path_template: "/v2/tournaments/{tournament_id}/groups" });
    expect(K9_ACTION_DEFINITIONS["cai.turnier.12.play"].operations.groups!.backend_routes[0]).toMatchObject({ method: "GET", normalized_path_template: "/v2/tournaments/{tournament_id}/groups" });
    expect(draw.input.safeParse({ club_id, operation: "groups_set", tournament_id: T, groups: [{ name: "B", entry_ids: [E] }] }).success).toBe(true);
    expect(draw.input.safeParse({ club_id, operation: "groups_set", tournament_id: T, groups: [{ name: "Q", entry_ids: [E] }] }).success).toBe(false);
    expect(matches.input.safeParse({ club_id, operation: "list", tournament_id: T, phase: "group", group: "A", round: 29 }).success).toBe(true);
    expect(play.input.safeParse({ club_id, operation: "matches", tournament_id: T, phase: "group", group: "B" }).success).toBe(true);
    expect(play.input.safeParse({ club_id, operation: "groups", tournament_id: T }).success).toBe(true);
    for (const [action, op] of [["cai.turnier.14.tennis_draw", "groups_set"], ["cai.turnier.15.matches", "groups"], ["cai.turnier.12.play", "groups"]] as const) {
      expect(hasK9OperationHandler(action, op)).toBe(true);
    }
  });

  test("outputs keep the group, the table and the qualifier placeholder", () => {
    const row = { rank: 1, entry_id: E, name: "S1", played: 3, wins: 3, losses: 0, sets_won: 6, sets_lost: 1, games_won: 38, games_lost: 20 };
    const groups = matches.output.parse({ competition_id: T, complete: false, groups: [{ name: "A", position: 0, complete: false, entries: [{ entry_id: E, name: "S1" }], table: [row] }] }) as { groups: { table: Record<string, unknown>[] }[] };
    expect(groups.groups[0]!.table[0]).toEqual(row);
    const match = matches.output.parse({ tournament_id: T, matches: [{ id: M, phase: "group", group: "A", label: "Gruppe A, Runde 1", home: { entry_id: null, placeholder: "1. Gruppe A" } }] }) as { matches: Record<string, unknown>[] };
    expect(match.matches[0]).toMatchObject({ group: "A", home: { placeholder: "1. Gruppe A" } });
    const evaluate = K9_ACTION_SCHEMAS["cai.turnier.09.evaluate"];
    const rows = evaluate.output.parse({ rows: [{ ...row, group: "A", complete: true, competition_id: T, reached_round: 4, out: false }] }) as { rows: Record<string, unknown>[] };
    expect(rows.rows[0]).toMatchObject({ group: "A", complete: true, games_won: 38, reached_round: 4 });
    // groups_set answers with the preview: the groups set by hand, empty table.
    const preview = draw.output.parse({ competition_id: T, complete: false, groups: [{ name: "B", position: 1, complete: false, entries: [{ entry_id: E, name: "S1" }], table: [] }] }) as { groups: { entries: unknown[] }[] };
    expect(preview.groups[0]!.entries).toHaveLength(1);
  });

  test("group sentences", () => {
    expect(reason("CONFLICT", "groups_invalid (t2_reason: size)")).toBe("Die Gruppen dürfen höchstens um eine Person voneinander abweichen und brauchen je mindestens zwei.");
    expect(reason("VALIDATION_FAILED", "groups_invalid (expected: 2, t2_reason: count)")).toBe("Diese Gruppe gibt es nicht oder sie ist doppelt: Das Turnier hat 2 Gruppen (A, B, …).");
    expect(reason("CONFLICT", "groups_invalid (t2_reason: advance)")).toContain("weiter");
    expect(reason("CONFLICT", "entries_too_few (minimum: 6)")).toBe("Zu wenige Teilnehmende für die Auslosung (mindestens 6).");
    expect(reason("CONFLICT", "not_applicable (t2_setting: groups.allocation)")).toBe("Gruppen von Hand einteilen geht nur bei einem Gruppenformat mit groups.allocation = manual.");
    expect(reason("VALIDATION_FAILED", "settings_invalid (t2_setting: groups.ranking)")).toBe("Die Einstellung groups.ranking ist ungültig.");
  });
});

describe("tennis-core v5: schleiferl, turnier-rahmen v3: gender", () => {
  const context = { request_id: T, surface: "cli", provider: null, subject_id: E, oauth_grant_id: M, club_id, department_id: null, scopes: ["club.read"],
    capability_version: null, locale: "de-DE", timezone: "Europe/Berlin" } as RequestContext;
  const reason = (code: "CONFLICT" | "VALIDATION_FAILED", detail: string) => (publicToolError(context, "https://mcp.comvenio.app",
    createConnectorError({ code, message: "intern", request_id: T, retryable: false, detail }), "write").structuredContent as { detail?: string }).detail ?? null;
  const entries = K9_ACTION_SCHEMAS["cai.turnier.04.entries"];
  const registration = K9_ACTION_SCHEMAS["cai.turnier.11.registration"];

  test("schleiferl preset, format and settings", () => {
    const create = { club_id, operation: "create", title: "Schleiferl", preset: "tennis_schleiferl" };
    expect(tournament.input.safeParse(create).success).toBe(true);
    const full = { schleiferl: { rounds: 5, play: "doubles", match: { mode: "fixed_games", games: 8 }, avoid_repeat: "partner_and_opponent", mixed: "required", sit_out_score: "win", ranking: ["points", "wins"], courts: 3 } };
    expect(tournament.input.safeParse({ ...create, settings: full }).success).toBe(true);
    for (const bad of [{ rounds: 13 }, { match: { games: 2 } }, { mixed: "sometimes" }, { ranking: ["goals"] }, { courts: 0 }]) {
      expect(tournament.input.safeParse({ ...create, settings: { schleiferl: bad } }).success).toBe(false);
    }
    const shown = tournament.output.parse({ id: T, settings: full }) as { settings: { schleiferl: Record<string, unknown> } };
    expect(shown.settings.schleiferl).toMatchObject({ rounds: 5, courts: 3, match: { mode: "fixed_games", games: 8 } });
    expect(matches.input.safeParse({ club_id, operation: "list", tournament_id: T, phase: "schleiferl", round: 3 }).success).toBe(true);
  });

  test("gender on entries and the single registration", () => {
    expect(entries.input.safeParse({ club_id, operation: "add", tournament_id: T, entries: [{ name: "Anna", kind: "single", members: [{ name: "Anna", gender: "f" }] }] }).success).toBe(true);
    expect(entries.input.safeParse({ club_id, operation: "add", tournament_id: T, entries: [{ name: "Anna", members: [{ name: "Anna", gender: "w" }] }] }).success).toBe(false);
    expect(registration.input.safeParse({ club_id, operation: "register", tournament_id: T, as: "single", display_name: "Ben", gender: "m" }).success).toBe(true);
  });

  test("outputs keep the persons of a side and the schleiferl ranking", () => {
    const side = { entry_id: null, name: "Anna / Ben", players: [{ entry_id: E, name: "Anna", start_no: 1 }, { entry_id: M, name: "Ben", start_no: 2 }] };
    const shown = matches.output.parse({ tournament_id: T, matches: [{ id: M, phase: "schleiferl", label: "Runde 2", home: side, away: side }] }) as { matches: { home: { players: unknown[] } }[] };
    expect(shown.matches[0]!.home.players).toHaveLength(2);
    const evaluate = K9_ACTION_SCHEMAS["cai.turnier.09.evaluate"];
    const row = { entry_id: E, name: "Anna", rank: 3, rank_to: 4, played: 3, sat_out: 1, wins: 2, draws: 0, losses: 1, games_won: 16, games_lost: 12, points: 4,
      score: { wins: 2.67, games_won: 21.33, games_lost: 16, games_diff: 5.33, points: 5.33 } };
    expect((evaluate.output.parse({ rows: [row] }) as { rows: Record<string, unknown>[] }).rows[0]).toMatchObject({ sat_out: 1, score: { wins: 2.67 } });
  });

  test("schleiferl and gender sentences", () => {
    expect(reason("CONFLICT", "rounds_complete (rounds: 4)")).toBe("Alle 4 Runden sind ausgelost; jetzt abschließen (operation: finish).");
    expect(reason("CONFLICT", "rounds_open (current: 2, rounds: 4)")).toBe("Es sind erst 2 von 4 Runden ausgelost; zuerst die nächste Runde (operation: next_round).");
    expect(reason("VALIDATION_FAILED", "entry_invalid (t2_reason: gender)")).toBe("Das Geschlecht ist f, m oder d (nur für Mixed, freiwillig).");
    expect(reason("VALIDATION_FAILED", "settings_invalid (t2_setting: schleiferl.courts)")).toBe("Die Einstellung schleiferl.courts ist ungültig.");
    expect(reason("CONFLICT", "dispute_not_allowed (reason: round_closed)")).toBe("Die nächste Runde ist schon ausgelost; jetzt entscheidet die Turnierleitung.");
    expect(reason("VALIDATION_FAILED", "entry_invalid (t2_reason: members)")).toBe("Ein Einzel hat genau eine Person.");
  });
});

describe("tennis-core v6: consolation", () => {
  test("preset, setting, filter and the consolation in bracket and ranking", () => {
    expect(tournament.input.safeParse({ club_id, operation: "create", title: "VM", preset: "tennis_ko_trost" }).success).toBe(true);
    expect(tournament.input.safeParse({ club_id, operation: "create", title: "VM", preset: "tennis_ko", settings: { knockout: { consolation: "first_match_losers" } } }).success).toBe(true);
    expect(matches.input.safeParse({ club_id, operation: "list", tournament_id: T, bracket: "consolation" }).success).toBe(true);
    expect(draw.input.safeParse({ club_id, operation: "bracket", tournament_id: T, bracket: "consolation" }).success).toBe(true);
    const shown = draw.output.parse({ competition_id: T, rounds: [], third_place: null, consolation: [{ round: 2, label: "Trostrunde – Halbfinale", matches: [{ id: M, bracket: "consolation" }] }] }) as { consolation: unknown[] };
    expect(shown.consolation).toHaveLength(1);
    const evaluate = K9_ACTION_SCHEMAS["cai.turnier.09.evaluate"];
    expect((evaluate.output.parse({ rows: [{ entry_id: E, rank: 1, rank_to: 1, bracket: "consolation" }] }) as { rows: Record<string, unknown>[] }).rows[0]).toMatchObject({ bracket: "consolation" });
  });
});
