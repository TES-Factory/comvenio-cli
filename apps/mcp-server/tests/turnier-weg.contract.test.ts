import { expect, test } from "bun:test";
import { createComvenioApiClient } from "@comvenio/comvenio-client";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";

import recorded from "./fixtures/tournament-way.json" with { type: "json" };
import { replay, type Exchange } from "./support/replay.ts";
import { clubs, guest, NOTICE_TEXT } from "../src/tools/meeting-tournament/clubs.ts";
import { createK9ToolSets } from "../src/tools/meeting-tournament/tool-sets.ts";

// The whole way of a tournament with other clubs, with nothing but the operations of the connector: every id and every
// version below comes out of an earlier answer. fixtures/tournament-way.json holds what the services answered to
// exactly these calls (contract turnier-vereine v1).

type Row = Record<string, JsonValue>;
const id = (tail: string) => `00000000-0000-4000-8000-${tail.padStart(12, "0")}`;
const edition = "cai.turnier.03.tournament", registration = "cai.turnier.11.registration";
type Action = typeof edition | typeof registration | typeof clubs | typeof guest;
const service = replay(recorded.exchanges as unknown as Exchange[]);

/** One club at the connector. `as` is its sign-in; `do` previews a change, confirms it and returns both. */
function signedIn(as: string, club_id: string, permissions: Record<string, boolean>) {
  const subject_id = crypto.randomUUID();
  const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.example.test", accessToken: as }, { fetch: service.fetch });
  const tool = createK9ToolSets({ client, write_safety: { async execute(_request, mutation) { return mutation(); } } }).tournament;
  const call = (action_id: Action, input: Row) => {
    const context: RequestContext = {
      club_id, subject_id, request_id: crypto.randomUUID(), surface: "cli", provider: null, oauth_grant_id: subject_id, department_id: null,
      scopes: ["event.read", "event.write", "club.read"], capability_version: "C".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
    };
    return tool.execute({
      action_id, input: { club_id, ...input }, context,
      capability_snapshot: { club_id, subject_id, member_id: subject_id, department_ids: [], sources: [], permissions, capability_version: context.capability_version!,
        generated_at: new Date().toISOString(), observed_at: new Date().toISOString(), expires_at: new Date(Date.now() + 60_000).toISOString() },
    });
  };
  return {
    /** A read, or the creation of a draft: neither asks for a confirmation. */
    async run(action_id: Action, input: Row) {
      const { status, result } = await call(action_id, input);
      expect(status).toBe("completed");
      return result as any;
    },
    async do(action_id: Action, input: Row) {
      const first = await call(action_id, input);
      expect(first.status).toBe("confirmation_required");
      const { preview } = first.result as unknown as { preview: { preview_id: string; confirmation_token: string; summary: string } };
      const done = await call(action_id, { ...input, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } });
      expect(done.status).toBe("completed");
      return { summary: preview.summary, result: done.result as any };
    },
  };
}

test("create, age class, settings, invite, report, confirm and call: all of it goes through the connector", async () => {
  const host = signedIn("host", id("c001"), { manage_tournaments: true });
  const visitor = signedIn("guest", id("c002"), {});

  const created = await host.run(edition, { operation: "create", title: "Sommercup", preset: "fussball_ko", starts_at: "2099-06-12T09:00:00Z" });
  const tournament_id = created.id as string;
  expect(created).toMatchObject({ age_key: null, age_class: null });

  const aged = await host.do(edition, { operation: "update", tournament_id, changes: { age_key: "U11" } });
  expect(aged.summary).toContain("Altersklasse von offen auf U11. Das Turnier ist damit für Jugend.");
  expect(aged.result).toMatchObject({ age_key: "U11", age_class: "youth", public_names: "start_no" });

  const headed = await host.do(edition, { operation: "update", tournament_id, expected_version: aged.result.version,
    changes: { venue: "Waldstadion", visibility: "public", registration: { closes_at: "2099-06-01T18:00:00Z" } } });
  expect(headed.summary).toContain("Meldeschluss 01.06.2099, 20:00:00");
  const limited = await host.do(registration, { operation: "configure", tournament_id, expected_version: headed.result.version, max_entries: 8 });
  expect(limited.summary).toContain("Platzgrenze 8");

  let settings = await host.run(clubs, { operation: "settings_get", tournament_id });
  expect(settings).toMatchObject({ access: "off", closes_at: "2099-06-01T18:00:00+00:00", missing: [] });
  settings = (await host.do(clubs, { operation: "settings_set", tournament_id, expected_version: settings.version,
    access: "invited", teams_per_club: 2, roster_min: 1, roster_max: 14, reply_by: "2099-05-15T18:00:00Z" })).result;

  const found = await host.run(clubs, { operation: "search", tournament_id, q: "Wiesenegg" });
  const invited = await host.do(clubs, { operation: "invite", tournament_id, request_id: id("f001"), message: "Servus aus Lindenau",
    clubs: [{ club_id: found.clubs[0].club_id }] });
  expect(invited.summary).toContain("TSV Wiesenegg");
  expect(invited.result.results).toMatchObject([{ result: "created" }]);

  const [{ tournament, invitation }] = (await visitor.run(guest, { operation: "invitations" })).invitations;
  expect(tournament).toMatchObject({ id: tournament_id, title: "Sommercup" });
  const accepted = await visitor.do(guest, { operation: "respond", tournament_id, invitation_id: invitation.id,
    expected_version: invitation.version, answer: "accepted" });
  expect(accepted.summary).toContain("Zusage an SV Lindenau");

  const [lions] = (await visitor.run(guest, { operation: "teams", sport: "football" })).teams;
  const { roster } = (await visitor.run(guest, { operation: "teams", team_season_id: lions.team_season_id })).team;
  const reported = await visitor.do(guest, { operation: "report", tournament_id, team_season_id: lions.team_season_id, request_id: id("f002"),
    notice: 1, roster: roster.map(({ roster_id }: Row) => ({ roster_id })) });
  expect(reported.summary).toContain(NOTICE_TEXT);

  const review = await host.run(clubs, { operation: "overview", tournament_id });
  const [waiting] = review.clubs[0].teams;
  expect(waiting).toMatchObject({ name: "Löwen", status: "submitted", age_key: "U11" });
  const confirmed = await host.do(clubs, { operation: "confirm", team_id: waiting.id, expected_version: waiting.version });
  expect(confirmed.result).toMatchObject({ status: "confirmed", public_name: "TSV Wiesenegg U11" });

  expect((await visitor.run(guest, { operation: "calls", sport: "football", postal_code: "94315" })).calls).toEqual([]);
  const now = await host.run(clubs, { operation: "settings_get", tournament_id });
  const called = await host.do(clubs, { operation: "settings_set", tournament_id, expected_version: now.version, access: "both" });
  for (const line of ["SV Lindenau", "Waldstadion", "U11"]) expect(called.summary).toContain(line);
  expect((await visitor.run(guest, { operation: "calls", sport: "football", postal_code: "94315" })).calls)
    .toMatchObject([{ tournament: { id: tournament_id, title: "Sommercup", age_key: "U11", venue: "Waldstadion" }, host: { name: "SV Lindenau" }, places: { max: 8, free: 7 } }]);
  expect((await host.run(registration, { operation: "list", tournament_id })).entries).toMatchObject([{ name: "TSV Wiesenegg U11" }]);

  expect(service.rest).toEqual([]);
});
