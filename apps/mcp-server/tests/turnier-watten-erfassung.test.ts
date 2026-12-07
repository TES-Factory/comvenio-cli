// Contract watten-result-entry v1 (section 6): the other side confirms or disputes a Watten game; disputed in the output.
import { describe, expect, test } from "bun:test";

import { createConnectorError, type RequestContext } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";
import { K9_ACTION_DEFINITIONS } from "../src/tools/meeting-tournament/definitions.ts";
import { hasK9OperationHandler } from "../src/tools/meeting-tournament/handlers.ts";
import { K9_ACTION_SCHEMAS } from "../src/tools/meeting-tournament/schemas.ts";

const play = K9_ACTION_SCHEMAS["cai.turnier.12.play"];
const G = "33333333-3333-4333-8333-333333333333";
const T = "11111111-1111-4111-8111-111111111111";
const club_id = "22222222-2222-4222-8222-222222222222";

describe("watten-result-entry v1: player operations", () => {
  test("confirm and dispute go to the service's game routes, for players too", () => {
    const ops = K9_ACTION_DEFINITIONS["cai.turnier.12.play"].operations;
    expect(ops.confirm!.backend_routes[0]).toMatchObject({ method: "POST", normalized_path_template: "/v2/games/{game_id}/confirm" });
    expect(ops.dispute!.backend_routes[0]).toMatchObject({ method: "POST", normalized_path_template: "/v2/games/{game_id}/dispute" });
    expect(ops.dispute!.permission_policy.owner_or_self_allowed).toBe(true);
    expect(hasK9OperationHandler("cai.turnier.12.play", "confirm")).toBe(true);
    expect(hasK9OperationHandler("cai.turnier.12.play", "dispute")).toBe(true);
    // The management decides with set or confirm; it has no dispute.
    expect(Object.keys(K9_ACTION_DEFINITIONS["cai.turnier.08.result"].operations)).not.toContain("dispute");
  });

  test("a dispute with or without a counter result", () => {
    expect(play.input.safeParse({ club_id, operation: "dispute", game_id: G }).success).toBe(true);
    const counter = { home: { wins: 0, points: 9 }, away: { wins: 1, points: 15 } };
    expect(play.input.safeParse({ club_id, operation: "dispute", game_id: G, ...counter }).success).toBe(true);
    expect(play.input.safeParse({ club_id, operation: "dispute", game_id: G, home: { wins: 0, points: -1 } }).success).toBe(false);
    expect(play.input.safeParse({ club_id, operation: "confirm", game_id: G }).success).toBe(true);
  });

  test("the output keeps disputed, the reporting side and the dispute", () => {
    const game = { id: G, status: "disputed", result_source: "report", reported_side: "home",
      dispute: { by_side: "away", result: { home: { wins: 0, points: 9 }, away: { wins: 1, points: 15 } }, at: "2026-12-07T12:00:00Z" } };
    const shown = play.output.parse(game) as Record<string, unknown>;
    expect(shown).toMatchObject({ status: "disputed", reported_side: "home", dispute: { by_side: "away" } });
    expect((play.output.parse({ id: G, status: "entered", dispute: null }) as Record<string, unknown>).dispute).toBeNull();
  });
});

describe("watten-result-entry v1: sentences", () => {
  const context = { request_id: T, surface: "cli", provider: null, subject_id: G, oauth_grant_id: T, club_id, department_id: null, scopes: ["club.read"],
    capability_version: null, locale: "de-DE", timezone: "Europe/Berlin" } as RequestContext;
  const reason = (code: "CONFLICT" | "PERMISSION_DENIED", detail: string) => (publicToolError(context, "https://mcp.comvenio.app",
    createConnectorError({ code, message: "intern", request_id: T, retryable: false, detail }), "write").structuredContent as { detail?: string }).detail ?? null;
  test("refusals name the rule", () => {
    expect(reason("PERMISSION_DENIED", "result_entry_not_allowed (reason: other_side_reported)"))
      .toBe("Die andere Seite hat schon gemeldet: bestätigen (confirm) oder widersprechen (dispute).");
    expect(reason("PERMISSION_DENIED", "result_entry_not_allowed"))
      .toBe("Bei diesem Turnier darfst du dieses Ergebnis nicht eintragen oder bestätigen; das regelt die Turnierleitung (result_entry).");
    expect(reason("CONFLICT", "game_disputed")).toBe("Das Ergebnis ist strittig; die Turnierleitung entscheidet.");
    expect(reason("CONFLICT", "result_set_by_management")).toBe("Das Ergebnis hat die Turnierleitung gesetzt; eine Meldung ändert es nicht.");
    expect(reason("CONFLICT", "dispute_not_allowed (reason: no_report)")).toBe("Es gibt keine Meldung einer Seite, der man widersprechen kann.");
    expect(reason("CONFLICT", "round_has_sheets (round: 2)")).toBe("Durchgang 2: An einem Tisch läuft schon ein Zettel; die Paarungen lassen sich nicht mehr ändern.");
    // An unchecked extra word never reaches the customer.
    expect(reason("PERMISSION_DENIED", "result_entry_not_allowed (reason: <b>x</b>)")).toBeNull();
  });
});
