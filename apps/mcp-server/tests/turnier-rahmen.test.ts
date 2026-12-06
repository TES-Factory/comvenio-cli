// Contract turnier-rahmen v1: competitions, entry mode with invitations, the frame setting result_entry.
import { describe, expect, test } from "bun:test";

import { K9_ACTION_DEFINITIONS } from "../src/tools/meeting-tournament/definitions.ts";
import { hasK9OperationHandler } from "../src/tools/meeting-tournament/handlers.ts";
import { K9_ACTION_SCHEMAS } from "../src/tools/meeting-tournament/schemas.ts";

const tournament = K9_ACTION_SCHEMAS["cai.turnier.03.tournament"];
const entries = K9_ACTION_SCHEMAS["cai.turnier.04.entries"];
const registration = K9_ACTION_SCHEMAS["cai.turnier.11.registration"];
const competitions = K9_ACTION_SCHEMAS["cai.turnier.13.competitions"];
const T = "11111111-1111-4111-8111-111111111111";
const C = "33333333-3333-4333-8333-333333333333";
const I = "44444444-4444-4444-8444-444444444444";
const club_id = "22222222-2222-4222-8222-222222222222";
const TOKEN = "a".repeat(32);

describe("turnier-rahmen v1: competitions (cai.turnier.13)", () => {
  test("list, create, update and delete are routed exactly as in the service", () => {
    const ops = K9_ACTION_DEFINITIONS["cai.turnier.13.competitions"].operations;
    expect(Object.keys(ops).sort()).toEqual(["create", "delete", "list", "update"]);
    expect(ops.list!.backend_routes[0]).toMatchObject({ method: "GET", normalized_path_template: "/v2/tournaments/{tournament_id}/competitions" });
    expect(ops.create!.backend_routes[0]).toMatchObject({ method: "POST", normalized_path_template: "/v2/tournaments/{tournament_id}/competitions" });
    expect(ops.update!.backend_routes[0]).toMatchObject({ method: "PATCH", normalized_path_template: "/v2/competitions/{competition_id}" });
    expect(ops.delete!.backend_routes[0]).toMatchObject({ method: "DELETE", normalized_path_template: "/v2/competitions/{competition_id}" });
    expect(ops.delete!.risk_class).toBe("critical_write");
    for (const name of Object.keys(ops)) expect(hasK9OperationHandler("cai.turnier.13.competitions", name)).toBe(true);
  });

  test("a competition key is lowercase letters, digits and _ and the kind is one of the cores", () => {
    const create = { club_id, operation: "create", tournament_id: T, key: "damen_einzel", title: "Damen-Einzel", entry_kind: "single" };
    expect(competitions.input.safeParse(create).success).toBe(true);
    expect(competitions.input.safeParse({ ...create, key: "Damen Einzel" }).success).toBe(false);
    expect(competitions.input.safeParse({ ...create, entry_kind: "trio" }).success).toBe(false);
    expect(competitions.input.safeParse({ club_id, operation: "update", competition_id: C, changes: { position: 2 } }).success).toBe(true);
    expect(competitions.input.safeParse({ club_id, operation: "update", competition_id: C, changes: { key: "x" } }).success).toBe(false);
  });

  test("the answer keeps the competitions of a tournament and the competition of an entry", () => {
    const main = { id: C, key: "main", title: "Preiswatten", format: "rounds", entry_kind: "pair", settings: {}, position: 0, entries_count: 12 };
    expect((competitions.output.parse({ competitions: [main] }) as { competitions: unknown[] }).competitions).toEqual([main]);
    const shown = tournament.output.parse({ id: T, competitions: [main], frame_settings: { result_entry: "report_confirm" }, entries: [{ id: I, competition_id: C }] }) as Record<string, unknown>;
    expect(shown.competitions).toEqual([main]);
    expect(shown.frame_settings).toEqual({ result_entry: "report_confirm" });
    expect((shown.entries as { competition_id: string }[])[0]!.competition_id).toBe(C);
    expect(entries.input.safeParse({ club_id, operation: "add", tournament_id: T, entries: [{ name: "A", competition_id: C }] }).success).toBe(true);
  });
});

describe("turnier-rahmen v1: entry mode and invitations (cai.turnier.11)", () => {
  test("entry_mode is configured, open stays as input", () => {
    expect(registration.input.safeParse({ club_id, operation: "configure", tournament_id: T, entry_mode: "invitation" }).success).toBe(true);
    expect(registration.input.safeParse({ club_id, operation: "configure", tournament_id: T, open: true }).success).toBe(true);
    expect(registration.input.safeParse({ club_id, operation: "configure", tournament_id: T, entry_mode: "everyone" }).success).toBe(false);
  });

  test("register takes an invitation token and a competition", () => {
    const register = { club_id, operation: "register", tournament_id: T, as: "solo", display_name: "Anna", invitation_token: TOKEN, competition_id: C };
    expect(registration.input.safeParse(register).success).toBe(true);
    expect(registration.input.safeParse({ ...register, invitation_token: "kurz" }).success).toBe(false);
  });

  test("the management creates, lists and revokes invitations; revoking asks for confirmation", () => {
    const ops = K9_ACTION_DEFINITIONS["cai.turnier.11.registration"].operations;
    expect(ops.invitations_create!.backend_routes[0]).toMatchObject({ method: "POST", normalized_path_template: "/v2/tournaments/{tournament_id}/invitations" });
    expect(ops.invitations_list!.backend_routes[0]).toMatchObject({ method: "GET", normalized_path_template: "/v2/tournaments/{tournament_id}/invitations" });
    expect(ops.invitation_revoke!.backend_routes[0]).toMatchObject({ method: "POST", normalized_path_template: "/v2/invitations/{invitation_id}/revoke" });
    expect(ops.invitation_revoke!.risk_class).toBe("critical_write");
    for (const name of ["invitations_create", "invitations_list", "invitation_revoke"]) expect(hasK9OperationHandler("cai.turnier.11.registration", name)).toBe(true);
    expect(registration.input.safeParse({ club_id, operation: "invitations_create", tournament_id: T, count: 20, max_uses: 1, label: "Jugend" }).success).toBe(true);
    expect(registration.input.safeParse({ club_id, operation: "invitations_create", tournament_id: T, count: 201 }).success).toBe(false);
    expect(registration.input.safeParse({ club_id, operation: "invitation_revoke", invitation_id: I }).success).toBe(true);
  });

  test("the token reaches the caller once on creation, never in a list", () => {
    const created = registration.output.parse({ invitations: [{ invitation_id: I, token: TOKEN, expires_at: "2026-12-20T00:00:00+00:00" }] }) as { invitations: { token?: string }[] };
    expect(created.invitations[0]!.token).toBe(TOKEN);
    const listed = registration.output.parse({ invitations: [{ invitation_id: I, label: "Anna", uses: 1, max_uses: 1, token_hash: "f".repeat(64) }] }) as { invitations: Record<string, unknown>[] };
    expect(listed.invitations[0]).not.toHaveProperty("token_hash");
    expect((registration.output.parse({ open: true, entry_mode: "invitation" }) as { entry_mode: string }).entry_mode).toBe("invitation");
  });
});

describe("turnier-rahmen v2: every tournament comes from a preset", () => {
  test("create without preset is refused before it reaches the service", () => {
    expect(tournament.input.safeParse({ club_id, operation: "create", title: "Ohne Vorlage" }).success).toBe(false);
    expect(tournament.input.safeParse({ club_id, operation: "create", title: "Mit Vorlage", preset: "preiswatten_11" }).success).toBe(true);
  });
});

describe("turnier-rahmen v1: result_entry", () => {
  test("is chosen when creating or before the start, with three values", () => {
    const create = { club_id, operation: "create", title: "Probe", preset: "preiswatten", frame_settings: { result_entry: "organizer" } };
    expect(tournament.input.safeParse(create).success).toBe(true);
    expect(tournament.input.safeParse({ ...create, frame_settings: { result_entry: "everybody" } }).success).toBe(false);
    expect(tournament.input.safeParse({ ...create, frame_settings: { who: "x" } }).success).toBe(false);
    expect(tournament.input.safeParse({ club_id, operation: "update", tournament_id: T, changes: { frame_settings: { result_entry: "report_final" } } }).success).toBe(true);
  });
});
