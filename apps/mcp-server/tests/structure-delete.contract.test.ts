import { describe, expect, test } from "bun:test";

import { K7_ACTION_DEFINITIONS } from "../src/tools/identity-club-member-team-role/index.ts";
import { accepts, allCalls, clubId, confirm, denied, expectDeclared, failure, lines, otherClub, prepare, refusesField, run, uid, writes, type Answers, type Json } from "./support/member-actions.ts";

// Deleting a position or an organ over the connector (club-service, contract club-position-delete v1.1).
const [board, committee, youth, chair, cashier, kitchen, trainer, seat, anna, paula, otto] = [30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40].map(uid) as
  [string, string, string, string, string, string, string, string, string, string, string];
const day = (offset: number) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date(Date.now() + offset * 86_400_000));
const german = (value: string) => value.split("-").reverse().join(".");
const position = (id: string, name: string, group: string, over: Json = {}): Json => ({ id, club_id: clubId, name, group_id: group, is_default: false, ...over });
const group = (id: string, name: string, over: Json = {}): Json => ({ id, club_id: clubId, name, parent_group_id: null, is_default: false, ...over });
let next = 500;
const term = (member: string, at: string, over: Json = {}): Json => ({ id: uid(next += 1), club_id: clubId, member_id: member, position_id: at, start_date: "2024-01-01", end_date: null, is_active: true, ...over });
const person = (id: string, first: string): Json => ({ id, club_id: clubId, first_name: first, last_name: "Probe" });

const TERMS = `GET member /member-position-assignments/by-club/${clubId}`;
const PEOPLE = `GET member /members/by_club/${clubId}`;
const terms = [
  term(anna, chair), term(anna, seat), term(paula, cashier), term(paula, kitchen), term(paula, seat), term(otto, cashier, { start_date: day(30) }),
  term(otto, chair, { end_date: day(-1), is_active: false }), term(otto, trainer),
];
const service = (over: Answers = {}): Answers => ({
  [`GET club /positions/${cashier}`]: position(cashier, "Kassier", board),
  [`GET club /positions/${seat}`]: position(seat, "Mitglied", board, { is_default: true }),
  [`GET club /groups/${board}`]: group(board, "Vorstand"),
  [`GET club /groups/by_club/${clubId}`]: [group(board, "Vorstand"), group(committee, "Festausschuss", { parent_group_id: board }), group(youth, "Jugend")],
  [`GET club /positions/by_club/${clubId}`]: [
    position(chair, "1. Vorstand", board), position(cashier, "Kassier", board), position(seat, "Mitglied", board, { is_default: true }),
    position(kitchen, "Küche", committee), position(trainer, "Trainer", youth),
  ],
  [TERMS]: terms,
  [PEOPLE]: [person(anna, "Anna"), person(paula, "Paula"), person(otto, "Otto")],
  [`DELETE club /positions/${cashier}`]: { message: "ok" },
  [`DELETE club /groups/${board}`]: { message: "ok" },
  ...over,
});
const POSITION = "cai.club.35.position_delete";
const GROUP = "cai.club.48.group_delete";
const one = { position_id: cashier };
const organ = { group_id: board };

describe("deleting a position or an organ", () => {
  test("definition, input and declared routes", async () => {
    for (const [id, input] of [[POSITION, one], [GROUP, organ]] as const) {
      expect(K7_ACTION_DEFINITIONS[id].risk_class).toBe("critical_write");
      expect(K7_ACTION_DEFINITIONS[id].confirmation).toBe("required");
      expect([...K7_ACTION_DEFINITIONS[id].required_scopes]).toEqual(["admin.write"]);
      expect(K7_ACTION_DEFINITIONS[id].permission_policy.all_of).toEqual(["manage_club_areas"]);
      expect(accepts(id, input)).toBe(true);
      refusesField(id, input, "member_id");
      expectDeclared(id, await allCalls(id, input, service()));
    }
  });

  test("a position: the preview names who loses the office, also one that has yet to begin", async () => {
    const { prepared, calls, result } = await confirm(POSITION, one, service());
    expect(prepared.safe_summary).toBe(
      "Löscht die Position „Kassier“ aus dem Organigramm des Vereins; sie erscheint dort nicht mehr. "
      + `Damit enden die Ämter von 2 Personen: Otto Probe (Kassier, ab ${german(day(30))}), Paula Probe (Kassier). Rechte, die nur daraus kommen, enden sofort. `
      + "Die Amtszeiten bleiben im Verlauf. Das lässt sich hier nicht rückgängig machen.",
    );
    expect(writes(calls)).toEqual([`DELETE club /positions/${cashier}`]);
    expect(result).toEqual({ deleted: true, id: cashier });
  });

  test("an organ: subgroups and their positions count, the seat only where it is all somebody has", async () => {
    const { prepared, calls, result } = await confirm(GROUP, organ, service());
    expect(prepared.safe_summary).toContain("Löscht das Organ „Vorstand“ mit 4 Positionen und 1 Untergruppe (Festausschuss) aus dem Organigramm des Vereins.");
    expect(prepared.safe_summary).toContain(`Damit enden die Ämter von 3 Personen: Anna Probe (1. Vorstand), Otto Probe (Kassier, ab ${german(day(30))}), Paula Probe (Kassier; Küche).`);
    expect(prepared.safe_summary).not.toContain("Trainer");
    expect(writes(calls)).toEqual([`DELETE club /groups/${board}`]);
    expect(result).toEqual({ deleted: true, id: board });
    const seated = await prepare(GROUP, organ, service({ [TERMS]: [term(anna, seat)] }));
    expect(seated.prepared.safe_summary).toContain("Damit endet das Amt von Anna Probe (Mitglied).");
  });

  test("nobody there, and a sign-in that may not see members", async () => {
    const empty = await prepare(POSITION, one, service({ [TERMS]: [] }));
    expect(empty.prepared.safe_summary).toContain("Niemand hat diese Position.");
    expect(lines(empty.calls)).not.toContain(PEOPLE);
    for (const code of ["PERMISSION_DENIED", "SCOPE_REQUIRED"] as const) {
      const { prepared, result } = await confirm(POSITION, one, service({ [TERMS]: denied(code) }));
      expect(prepared.safe_summary).toContain("Hat jemand dieses Amt, endet es damit.");
      expect(result.deleted).toBe(true);
    }
    expect((await prepare(POSITION, one, service({ [PEOPLE]: denied("PERMISSION_DENIED") }))).prepared.safe_summary).toContain("ein Mitglied (Kassier)");
  });

  test("somebody got the office after the preview, or the organ grew: nothing is sent", async () => {
    const changed = service({ [TERMS]: [...terms, term(anna, cashier)] });
    const { prepared } = await prepare(POSITION, one, service());
    expect(await failure(run(POSITION, one, changed, prepared.bound as Json))).toMatchObject({ code: "CONFLICT", detail: "member_preview_outdated", nothingWritten: true });
    const before = await prepare(GROUP, organ, service());
    const grown = service({ [`GET club /groups/by_club/${clubId}`]: [group(board, "Vorstand"), group(committee, "Festausschuss", { parent_group_id: board }), group(youth, "Jugend", { parent_group_id: board })] });
    expect(await failure(run(GROUP, organ, grown, before.prepared.bound as Json))).toMatchObject({ detail: "member_preview_outdated" });
    expect((await failure(run(POSITION, one, service()))).code).toBe("CONFIRMATION_MISMATCH");
  });

  test("another club and what belongs to the organ by itself", async () => {
    expect((await failure(prepare(POSITION, one, service({ [`GET club /positions/${cashier}`]: position(cashier, "Kassier", board, { club_id: otherClub }) })))).code).toBe("TENANT_MISMATCH");
    expect((await failure(prepare(GROUP, organ, service({ [`GET club /groups/${board}`]: group(board, "Vorstand", { club_id: otherClub }) })))).code).toBe("TENANT_MISMATCH");
    expect(await failure(prepare(POSITION, { position_id: seat }, service()))).toMatchObject({ code: "VALIDATION_FAILED", detail: "structure_default_stays" });
    expect(await failure(prepare(GROUP, organ, service({ [`GET club /groups/${board}`]: group(board, "Vorstand", { is_default: true }) })))).toMatchObject({ detail: "structure_default_stays" });
  });

  test("a refusal of the service keeps its reason; „nothing changed“ only where that is certain", async () => {
    const refused = (detail: string) => failure(confirm(GROUP, organ, service(), service({ [`DELETE club /groups/${board}`]: denied("CONFLICT", detail) })));
    expect(await refused("LAST_CLUB_ADMIN: x")).toMatchObject({ detail: "position_last_club_admin", nothingWritten: true });
    const imprint = await refused("CONTENT_RESPONSIBLE: x");
    expect(imprint).toMatchObject({ detail: "structure_in_imprint" });
    expect(imprint.shown).toContain("Das Impressum des Vereins nennt");
    const grown = await refused("STRUCTURE_CHANGED: x");
    expect(grown).toMatchObject({ code: "CONFLICT", detail: "structure_changed", nothingWritten: false });
    expect(grown.shown).toContain("Ämter darin sind schon beendet.");
  });
});
