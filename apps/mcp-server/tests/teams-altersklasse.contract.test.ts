import { describe, expect, test } from "bun:test";
import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";

import recorded from "./fixtures/tournament-clubs.json" with { type: "json" };
import team from "../../../src/schema/team.json" with { type: "json" };
import { notSavedFields } from "../src/field-not-saved.ts";
import { K7_ACTION_HANDLERS as handlers } from "../src/tools/identity-club-member-team-role/handlers.ts";
import { K7_ACTION_SCHEMAS as schemas } from "../src/tools/identity-club-member-team-role/index.ts";

// Contract sport-register v1: the sports STOCKSPORT and DARTS and the age class of a team. The answers were given by the
// member-service itself.

type Row = Record<string, JsonValue>;
const answers = recorded as unknown as Record<string, { request: Row; body: Row | Row[] }>;
const clubId = "00000000-0000-4000-8000-00000000c002", teamId = "00000000-0000-4000-9000-000000000006";
const left = (sent: Row, kept: unknown) => Object.keys(sent).filter((key) => !Object.hasOwn(kept as Row, key)).sort();
const CREATE = ["cai.team.03.create", "cai.teams.03.create"] as const;
const UPDATE = ["cai.team.04.update", "cai.teams.04.update"] as const;

describe("age class and new sports of a team", () => {
  test("creating sends them as the service took them, and leaves an unnamed age class out", () => {
    for (const action of CREATE) {
      for (const name of ["member_team_create", "member_team_create_derived"]) {
        const { club_id: _club, ...sent } = answers[name]!.request;
        const parsed = schemas[action].input.parse({ club_id: clubId, team: sent }) as { team: Row };
        expect(parsed.team).toEqual(sent);
      }
      // The service derives a missing age class from age_group; null would say "none" for good.
      const { club_id: _own, ...derived } = answers.member_team_create_derived!.request;
      expect(schemas[action].input.parse({ club_id: clubId, team: derived })).not.toHaveProperty("team.age_key");
    }
  });

  test("changing sets, empties and refuses an age class", () => {
    for (const action of UPDATE) {
      const parse = (changes: Row) => schemas[action].input.safeParse({ club_id: clubId, team_id: teamId, changes });
      expect((parse(answers.member_team_update!.request).data as { changes: Row }).changes).toEqual({ age_key: "O50" });
      expect((parse({ age_key: null }).data as { changes: Row }).changes).toEqual({ age_key: null });
      for (const good of ["ADULT", "U5", "U11", "U23", "O30", "O80"]) expect(parse({ age_key: good }).success).toBe(true);
      // O95 is what the service refused with age_key_invalid.
      for (const bad of [answers.member_team_age_key_invalid!.request.age_key!, "", "U4", "U24", "O29", "O81", "Ü50", "adult", "U011"]) expect(parse({ age_key: bad }).success).toBe(false);
      for (const sport of ["STOCKSPORT", "DARTS"]) expect(parse({ sport_type: sport }).success).toBe(true);
      expect(parse({ sport_type: "WATTEN" }).success).toBe(false);
    }
  });

  test("reading shows them; what else the service sends is left out by name", () => {
    const rows = answers.member_team_list!.body as Row[];
    expect(rows.map((row) => row.sport_type)).toContain("DARTS");
    const listed = schemas["cai.team.01.list"].output.parse(rows) as Row[];
    const seasonal = schemas["cai.teams.01.list"].output.parse(rows) as Row[];
    for (const parsed of [listed, seasonal]) {
      expect(parsed.map((row) => [row.sport_type, row.age_key])).toEqual(rows.map((row) => [row.sport_type!, row.age_key!]));
    }
    for (const [at, row] of rows.entries()) {
      // cai.team.* is the team without its category (cai.teams.*) and its seasons (cai.teams.06.season_list).
      expect(left(row, listed[at])).toEqual(["active_seasons", "archived_at", "category_id", "category_name_snapshot", "created_at"]);
      // cai.teams.* leaves out logo, calendar times and the link to another provider, which stand in cai.team.*.
      expect(left(row, seasonal[at])).toEqual(["active_seasons", "buffer_after_minutes", "buffer_before_minutes", "created_at",
        "external_provider_id", "external_team_key", "logo_url", "required_resource_count"]);
    }
    for (const action of ["cai.team.02.show", "cai.team.03.create", "cai.team.04.update", "cai.teams.02.show", "cai.teams.03.create", "cai.teams.04.update"] as const) {
      expect(schemas[action].output.parse(answers.member_team_update!.body)).toMatchObject({ sport_type: "DARTS", age_key: "O50" });
    }
  });

  test("an age class the service did not keep is reported, and only that", async () => {
    const saved = answers.member_team_update!.body as Row;
    const { age_key: _none, ...older } = saved;
    const context = { club_id: clubId, request_id: crypto.randomUUID() } as RequestContext;
    const run = (action: (typeof CREATE | typeof UPDATE)[number], fields: Row, answer: Row) => handlers[action]!(
      { club_id: clubId, ...(action.includes(".03.") ? { team: fields } : { team_id: teamId, changes: fields }) }, context,
      { timeout_ms: 1, request: async () => structuredClone(answer) } as unknown as ComvenioApiClient);
    for (const action of [...CREATE, ...UPDATE]) {
      expect(await run(action, { name: "Löwen", age_key: "O50" }, saved)).toEqual(saved);
      expect(await run(action, { age_key: null }, { ...saved, age_key: null })).toMatchObject({ age_key: null });
      // Whoever does not send it goes on as before, whether the service derives one or does not know the field.
      for (const answer of [saved, older]) expect(await run(action, { name: "Löwen" }, answer)).toEqual(answer);
      for (const [sent, answer] of [["U11", older], ["U11", saved], ["U11", { ...saved, age_key: null }], [null, saved], [null, older]] as [string | null, Row][]) {
        const error = await run(action, { name: "Löwen", age_key: sent }, answer).then(() => null, (thrown: unknown) => thrown);
        expect(notSavedFields(error)).toEqual(["age_key"]);
      }
    }
  });

  test("a sport or age class this connector does not know yet does not take the list away", () => {
    const [row] = answers.member_team_list!.body as Row[];
    for (const action of ["cai.team.01.list", "cai.teams.01.list"] as const) {
      expect(schemas[action].output.parse([{ ...row!, sport_type: "KEGELN", age_key: "O85" }])).toMatchObject([{ sport_type: "KEGELN", age_key: "O85" }]);
    }
  });

  test("the schema the command line shows names them", () => {
    expect(team.enums.sport_type).toEqual(expect.arrayContaining(["STOCKSPORT", "DARTS"]));
    expect(team.team_create_optional_fields).toContain("age_key");
    expect(team.team_update_fields).toContain("age_key");
  });
});
