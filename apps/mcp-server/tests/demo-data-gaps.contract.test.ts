// Gaps found while building demo data with the CLI (2026-12-08): votes, recipe units and
// buildings. Each case sends what the service accepts or is refused before it reaches it.
import { describe, expect, test } from "bun:test";

import { executeK9Operation } from "../src/tools/meeting-tournament/handlers.ts";
import { K9_ACTION_SCHEMAS } from "../src/tools/meeting-tournament/schemas.ts";
import { K10_ACTION_SCHEMAS } from "../src/tools/booking-object-task/schemas.ts";
import { executeK11Operation } from "../src/tools/supply-menu-shopping/handlers.ts";
import { K11_ACTION_SCHEMAS } from "../src/tools/supply-menu-shopping/schemas.ts";

type Sent = { method: string; path: string; query?: Record<string, string>; body?: unknown };
function recorder(answer: unknown = {}) {
  const sent: Sent[] = [];
  const client = { request: async (r: Sent) => { sent.push(r); return answer; } } as never;
  return { sent, client };
}

const club = "57eb2f95-238c-4f3f-a932-aa8e20959510";
const decisionId = "0b6f2c1e-4a3d-4c2b-9e1f-8a7d6c5b4a39";
const optionA = "1a1a1a1a-1a1a-4a1a-8a1a-1a1a1a1a1a1a";
const optionB = "2b2b2b2b-2b2b-4b2b-8b2b-2b2b2b2b2b2b";
const person = "3c3c3c3c-3c3c-4c3c-8c3c-3c3c3c3c3c3c";
const context = { request_id: "req-demo", scopes: ["meeting.write"], club_id: club } as never;
const decisionAction = "cai.meeting.06.decision_create_agenda_update_cancel_option_add_options_add_promote";
const voteAction = "cai.meeting.08.vote_cast_cast_bulk_proxy_proxy_bulk_option_retract_retract";

// GET /decisions/{id}/agenda-item answers the agenda item with its decisions (AgendaItemReadWithDetails).
const agendaItem = (decisionClub: string) => ({ id: optionB, club_id: decisionClub, decisions: [{ id: decisionId, club_id: decisionClub }] });

async function run(actionId: typeof decisionAction | typeof voteAction, raw: Record<string, unknown>, decisionClub = club) {
  const input = K9_ACTION_SCHEMAS[actionId].input.parse({ club_id: club, ...raw });
  const sent: Sent[] = [];
  const client = { request: async (r: Sent) => { sent.push(r); return r.method === "GET" ? agendaItem(decisionClub) : {}; } } as never;
  await executeK9Operation(actionId, String(raw.operation), input as never, context, client);
  const [preflight, ...writes] = sent;
  expect(preflight).toMatchObject({ method: "GET", path: `/decisions/${decisionId}/agenda-item` });
  return writes;
}

async function refusedCode(promise: Promise<unknown>): Promise<string> {
  try { await promise; } catch (error) { return (error as { code?: string }).code ?? String(error); }
  return "not refused";
}

describe("gap 4: voting options and votes in the body of the meeting-service", () => {
  test("an option carries label, decision and the club of the sign-in", async () => {
    const one = await run(decisionAction, { operation: "option_add", decision_id: decisionId, option: { label: "Ja" } });
    expect(one).toEqual([{ method: "POST", service: "meeting", path: `/decisions/${decisionId}/options`, context, body: { label: "Ja", decision_id: decisionId, club_id: club } } as never]);
    const many = await run(decisionAction, { operation: "options_add", decision_id: decisionId, options: [{ label: "Ja" }, { label: "Nein" }] });
    expect(many[0]!.path).toBe(`/decisions/${decisionId}/options/batch`);
    expect(many[0]!.body).toEqual([
      { label: "Ja", decision_id: decisionId, club_id: club },
      { label: "Nein", decision_id: decisionId, club_id: club },
    ]);
  });

  test("a decision of another club is refused before any option or vote is written (codex finding 3)", async () => {
    const other = "4d4d4d4d-4d4d-4d4d-8d4d-4d4d4d4d4d4d";
    for (const [actionId, raw] of [
      [decisionAction, { operation: "option_add", decision_id: decisionId, option: { label: "Ja" } }],
      [voteAction, { operation: "cast", decision_id: decisionId, vote: { voting_option_id: optionA } }],
      [voteAction, { operation: "proxy_bulk", decision_id: decisionId, proxy_votes: [{ voting_option_id: optionA, voter_user_id: person }] }],
    ] as const) {
      const sent: Sent[] = [];
      const client = { request: async (r: Sent) => { sent.push(r); return agendaItem(other); } } as never;
      const input = K9_ACTION_SCHEMAS[actionId].input.parse({ club_id: club, ...raw });
      expect(await refusedCode(executeK9Operation(actionId, raw.operation, input as never, context, client))).toBe("TENANT_MISMATCH");
      expect(sent.map((r) => r.method)).toEqual(["GET"]);
    }
  });

  test("an option is only a label: counts, another club or an empty label are refused here", () => {
    const schema = K9_ACTION_SCHEMAS[decisionAction].input;
    const base = { club_id: club, operation: "option_add", decision_id: decisionId };
    expect(schema.safeParse({ ...base, option: { label: "Ja", vote_count: 3 } }).success).toBe(false);
    expect(schema.safeParse({ ...base, option: { label: "Ja", club_id: optionA } }).success).toBe(false);
    expect(schema.safeParse({ ...base, option: { label: " " } }).success).toBe(false);
    expect(schema.safeParse({ ...base, operation: "options_add", options: ["Ja", "Nein"] }).success).toBe(false);
  });

  test("votes use voting_option_id; bulk bodies are the service's objects", async () => {
    const cast = await run(voteAction, { operation: "cast", decision_id: decisionId, vote: { voting_option_id: optionA, voter_name: "Gast Huber" } });
    expect(cast[0]).toMatchObject({ method: "POST", path: `/votes/${decisionId}/cast`, body: { voting_option_id: optionA, voter_name: "Gast Huber" } });
    const bulk = await run(voteAction, { operation: "cast_bulk", decision_id: decisionId, voting_option_ids: [optionA, optionB] });
    expect(bulk[0]).toMatchObject({ path: `/votes/${decisionId}/cast/bulk`, body: { voting_option_ids: [optionA, optionB] } });
    const proxy = await run(voteAction, { operation: "proxy", decision_id: decisionId, proxy_vote: { voting_option_id: optionA, voter_user_id: person, proxy_note: "Vollmacht liegt vor" } });
    expect(proxy[0]).toMatchObject({ path: `/votes/${decisionId}/proxy`, body: { voting_option_id: optionA, voter_user_id: person, proxy_note: "Vollmacht liegt vor" } });
    const proxies = await run(voteAction, { operation: "proxy_bulk", decision_id: decisionId, proxy_votes: [{ voting_option_id: optionB, voter_participant_id: person }], proxy_note: "Vollmachten" });
    expect(proxies[0]).toMatchObject({ path: `/votes/${decisionId}/proxy/bulk`, body: { votes: [{ voting_option_id: optionB, voter_participant_id: person }], proxy_note: "Vollmachten" } });
  });

  test("the old forms that the service refused are refused here", () => {
    const schema = K9_ACTION_SCHEMAS[voteAction].input;
    const base = { club_id: club, decision_id: decisionId };
    expect(schema.safeParse({ ...base, operation: "cast", vote: { option_id: optionA } }).success).toBe(false);
    expect(schema.safeParse({ ...base, operation: "cast_bulk", votes: [{ voting_option_id: optionA }] }).success).toBe(false);
    // A proxy vote names for whom it is cast.
    expect(schema.safeParse({ ...base, operation: "proxy", proxy_vote: { voting_option_id: optionA } }).success).toBe(false);
    expect(schema.safeParse({ ...base, operation: "proxy_bulk", proxy_votes: [{ voting_option_id: optionA }] }).success).toBe(false);
    // Exactly one person per proxy vote (codex finding 4).
    const both = { voting_option_id: optionA, voter_user_id: person, voter_participant_id: optionB };
    expect(schema.safeParse({ ...base, operation: "proxy", proxy_vote: both }).success).toBe(false);
    expect(schema.safeParse({ ...base, operation: "proxy_bulk", proxy_votes: [both] }).success).toBe(false);
    // A repeated option or person would count twice (codex finding 5).
    expect(schema.safeParse({ ...base, operation: "cast_bulk", voting_option_ids: [optionA, optionA.toUpperCase()] }).success).toBe(false);
    const twice = { voting_option_id: optionA, voter_user_id: person };
    expect(schema.safeParse({ ...base, operation: "proxy_bulk", proxy_votes: [twice, twice] }).success).toBe(false);
    expect(schema.safeParse({ ...base, operation: "proxy_bulk", proxy_votes: [twice, { ...twice, voting_option_id: optionB }] }).success).toBe(true);
  });
});

describe("gap 5: recipe and supply units the supply-service can store", () => {
  const create = K11_ACTION_SCHEMAS["cai.recipe.01.create"].input;

  test("pinch, tsp, tbsp and cup are refused with a reason before the service", () => {
    for (const unit of ["pinch", "tsp", "tbsp", "cup"]) {
      const result = create.safeParse({ club_id: club, name: "Kaiserschmarrn", ingredients: [{ name: "Salz", quantity: 1, unit }] });
      expect(result.success).toBe(false);
      expect(JSON.stringify(result.error?.issues)).toContain("Einheit nicht speicherbar");
    }
  });

  test("the stored units still pass and reach the service unchanged", async () => {
    const input = create.parse({ club_id: club, name: "Kaiserschmarrn", ingredients: [{ name: "Salz", quantity: 2, unit: "gr" }, { name: "Eier", quantity: 4 }] });
    const { sent, client } = recorder({ id: decisionId, club_id: club });
    await executeK11Operation("cai.recipe.01.create", "create", input as never, context, client);
    expect((sent[0]!.body as { ingredients: unknown }).ingredients).toEqual([{ name: "Salz", quantity: 2, unit: "gr" }, { name: "Eier", quantity: 4, unit: "pc" }]);
  });
});

describe("gap 6: a building needs an address", () => {
  const building = K10_ACTION_SCHEMAS["cai.object.06.building_list_show_create_update_delete"].input;
  const base = { club_id: club, operation: "create", building: { name: "Vereinsheim", department_id: optionA } };

  test("without address, null or blank the create is refused before the service", () => {
    expect(building.safeParse(base).success).toBe(false);
    expect(building.safeParse({ ...base, building: { ...base.building, address: null } }).success).toBe(false);
    const blank = building.safeParse({ ...base, building: { ...base.building, address: "  " } });
    expect(blank.success).toBe(false);
    expect(JSON.stringify(blank.error?.issues)).toContain("Adresse");
    expect(building.safeParse({ ...base, building: { ...base.building, address: "Dorfplatz 1, 83000 Musterdorf" } }).success).toBe(true);
  });

  test("an update cannot clear the address", () => {
    const update = { club_id: club, operation: "update", building_id: optionB };
    expect(building.safeParse({ ...update, changes: { address: null } }).success).toBe(false);
    expect(building.safeParse({ ...update, changes: { address: "Dorfplatz 2" } }).success).toBe(true);
  });
});
