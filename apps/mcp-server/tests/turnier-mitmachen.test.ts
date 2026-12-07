// Contract turnier-mitmachen v1 (section 6, step 3): player card, reaction and tip in cai.turnier.16.view.
import { describe, expect, test } from "bun:test";

import { createConnectorError, type RequestContext } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";
import { K9_ACTION_DEFINITIONS } from "../src/tools/meeting-tournament/definitions.ts";
import { hasK9OperationHandler } from "../src/tools/meeting-tournament/handlers.ts";
import { K9_ACTION_SCHEMAS } from "../src/tools/meeting-tournament/schemas.ts";

const view = K9_ACTION_SCHEMAS["cai.turnier.16.view"];
const T = "11111111-1111-4111-8111-111111111111";
const S = "33333333-3333-4333-8333-333333333333";
const club_id = "22222222-2222-4222-8222-222222222222";

describe("turnier-mitmachen v1: operations", () => {
  test("routes are exactly the service's, for players", () => {
    const ops = K9_ACTION_DEFINITIONS["cai.turnier.16.view"].operations;
    expect(ops.player_card!.backend_routes[0]).toMatchObject({ method: "GET", normalized_path_template: "/v2/view/players/me" });
    expect(ops.react!.backend_routes[0]).toMatchObject({ method: "PUT", normalized_path_template: "/v2/view/tournaments/{tournament_id}/ticker/{seq}/reaction" });
    expect(ops.tip!.backend_routes[0]).toMatchObject({ method: "PUT", normalized_path_template: "/v2/tournaments/{tournament_id}/tip" });
    for (const name of ["player_card", "react", "tip"]) expect(hasK9OperationHandler("cai.turnier.16.view", name)).toBe(true);
  });

  test("inputs: three reactions or none, a tip by start number, no person id", () => {
    expect(view.input.safeParse({ club_id, operation: "player_card" }).success).toBe(true);
    expect(view.input.safeParse({ club_id, operation: "react", tournament_id: T, seq: 4, reaction: "applaus" }).success).toBe(true);
    expect(view.input.safeParse({ club_id, operation: "react", tournament_id: T, seq: 4, reaction: null }).success).toBe(true);
    expect(view.input.safeParse({ club_id, operation: "react", tournament_id: T, seq: 4, reaction: "buh" }).success).toBe(false);
    expect(view.input.safeParse({ club_id, operation: "tip", tournament_id: T, start_no: 7 }).success).toBe(true);
    expect(view.input.safeParse({ club_id, operation: "tip", tournament_id: T, start_no: 0 }).success).toBe(false);
    expect(view.input.safeParse({ club_id, operation: "player_card", user_id: S }).success).toBe(false);
  });

  test("outputs keep the card, the counts and the tips", () => {
    const card = view.output.parse({
      club_id, entries: 2, titles: 1,
      editions: [{ tournament_id: T, series_id: S, title: "Preiswatten 2025", edition: "2025", status: "finished", rank: 1, rank_shared: false, final: true, wins: 9, matches_won: 5, points: 151 }],
      badges: [{ key: "defending_champion", series_id: S, edition: "2025" }], head_to_head: [{ opponent_label: "Paar 4", played: 2, won: 1 }],
    }) as Record<string, unknown>;
    expect(card).toMatchObject({ titles: 1, editions: [{ rank: 1, final: true, points: 151 }], head_to_head: [{ played: 2 }] });
    const ticker = view.output.parse({ items: [{ seq: 3, kind: "game_result", reactions: { applaus: 3 }, mine: "applaus" }] }) as { items: Record<string, unknown>[] };
    expect(ticker.items[0]).toMatchObject({ reactions: { applaus: 3 }, mine: "applaus" });
    const t = view.output.parse({ id: T, reactions_version: 5, tips: { count: 42, mine: 7, winner_start_nos: [7], correct: 9 } }) as Record<string, unknown>;
    expect(t).toMatchObject({ reactions_version: 5, tips: { count: 42, mine: 7, correct: 9 } });
  });
});

describe("turnier-mitmachen v1: sentences", () => {
  const context = { request_id: T, surface: "cli", provider: null, subject_id: S, oauth_grant_id: T, club_id, department_id: null, scopes: ["club.read"],
    capability_version: null, locale: "de-DE", timezone: "Europe/Berlin" } as RequestContext;
  const reason = (code: "CONFLICT" | "VALIDATION_FAILED", detail: string) => (publicToolError(context, "https://mcp.comvenio.app",
    createConnectorError({ code, message: "intern", request_id: T, retryable: false, detail }), "write").structuredContent as { detail?: string }).detail ?? null;
  test("refusals in words", () => {
    expect(reason("CONFLICT", "reaction_not_allowed")).toBe("Auf Regelverstöße und Strafen gibt es keine Reaktionen.");
    expect(reason("CONFLICT", "tips_closed")).toMatch(/Tipps sind geschlossen/);
    expect(reason("VALIDATION_FAILED", "tip_invalid (start_no: 99, t2_reason: start_no)")).toBe("Startnummer 99 ist kein bestätigter Eintrag dieses Turniers.");
  });
});
