import { describe, expect, test } from "bun:test";
import { createComvenioApiClient, isConnectorError } from "@comvenio/comvenio-client";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";

import recorded from "./fixtures/tournament-clubs.json" with { type: "json" };
import recordedReleased from "./fixtures/tournament-clubs-released.json" with { type: "json" };
import recordedWay from "./fixtures/tournament-way.json" with { type: "json" };
import { publicToolError } from "../src/public-tool-error.ts";
import { clubs, guest, NOTICE_TEXT } from "../src/tools/meeting-tournament/clubs.ts";
import { CLUB_REFUSAL_CODES } from "../src/tools/meeting-tournament/clubs-refusals.ts";
import { K9_ACTION_DEFINITIONS as definitions } from "../src/tools/meeting-tournament/definitions.ts";
import { K9_ACTION_SCHEMAS as schemas } from "../src/tools/meeting-tournament/schemas.ts";
import { createK9ToolSets } from "../src/tools/meeting-tournament/tool-sets.ts";

// Contract turnier-vereine v1 § 12 with its v1.1 list. Every answer below was given by the tournament- or the
// member-service itself (fixtures/tournament-clubs.json); the real client of the connector reads them.

type Row = Record<string, JsonValue>;
const edition = "cai.turnier.03.tournament", registration = "cai.turnier.11.registration", control = "cai.turnier.05.control";
type Action = typeof clubs | typeof guest | typeof edition | typeof registration | typeof control;
interface Answer { method: string; path: string; query: Record<string, string | number>; request: Row | null; status: number; body: JsonValue }
const answers = { ...recorded, ...recordedWay.age } as unknown as Record<string, Answer>;
const presets = recordedWay.exchanges[0] as unknown as Answer;
const id = (tail: string) => `00000000-0000-4000-8000-${tail.padStart(12, "0")}`;
const HOST = id("c001"), GUEST = id("c002"), OTHER = id("c003");
/** The tournament a recording is about. */
const about = (name: string) => /\/tournaments\/([0-9a-f-]{36})/u.exec(answers[name]!.path)![1]!;
const CUP = id("3"), CALLED = about("settings_open"), INVITED = id("8"), MAILED = id("9"), LIONS = id("17"), BEARS = id("1c"), ENTERED = id("20");
const subject_id = crypto.randomUUID();
const contextOf = (club_id: string): RequestContext => ({
  club_id, subject_id, request_id: crypto.randomUUID(), surface: "cli", provider: null, oauth_grant_id: subject_id, department_id: null,
  scopes: ["event.read", "event.write", "club.read"], capability_version: "C".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
});

/** The recorded state as a read of the same object, for example a confirmed team after its confirmation. */
const stateFrom = (name: string, path: string): Answer => ({ ...answers[name]!, method: "GET", path, request: null, status: 200 });
const team = (name: string, key = LIONS) => stateFrom(name, `/v2/club-teams/${key}`);
const club = (club_id: string, name: string, more: Row = {}) => ({ id: club_id, name, city: "Wiesenegg", postal_code: "94315", is_active: true, is_verified: true, is_demo: false, deleted_at: null, ...more });
const batch = (rows: Row[]): Answer => ({ method: "GET", path: "/clubs/batch", query: {}, request: null, status: 200, body: rows as JsonValue });

function connector(club_id: string, service: (string | Answer)[], permissions: Record<string, boolean> = { manage_tournaments: true }) {
  const sent: { method: string; service: string; path: string; query: Record<string, string>; body: Row | null }[] = [];
  const stock = service.map((entry) => typeof entry === "string" ? answers[entry]! : entry);
  if (stock.some((entry) => !entry)) throw new Error(`unknown recording in ${JSON.stringify(service)}`);
  const context = contextOf(club_id);
  const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.example.test", accessToken: "x" }, {
    fetch: (async (url: string | URL, init: RequestInit) => {
      const { pathname, searchParams } = new URL(String(url));
      const [, name, ...rest] = pathname.split("/");
      const call = { method: String(init.method), service: name!, path: `/${rest.join("/")}`, query: Object.fromEntries(searchParams), body: init.body ? JSON.parse(String(init.body)) as Row : null };
      sent.push(call);
      const found = stock.find((entry) => entry.method === call.method && entry.path === call.path
        && Object.entries(entry.query).every(([key, value]) => call.query[key] === String(value))
        && (entry.path === "/clubs/batch" || Object.keys(entry.query).length === Object.keys(call.query).length)
        && (entry.request?.dry_run === true) === (call.body?.dry_run === true));
      if (!found) throw new Error(`no recording for ${call.method} ${pathname} ${JSON.stringify(call.query)}`);
      return new Response(JSON.stringify(found.body), { status: found.status, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch,
  });
  const tool = createK9ToolSets({ client, write_safety: { async execute(_request, mutation) { return mutation(); } } }).tournament;
  const call = (action_id: Action, input: Row, own = club_id) => tool.execute({
    action_id, input: { club_id: own, ...input }, context,
    capability_snapshot: { club_id, subject_id, member_id: subject_id, department_ids: [], sources: [], permissions, capability_version: context.capability_version!,
      generated_at: new Date().toISOString(), observed_at: new Date().toISOString(), expires_at: new Date(Date.now() + 60_000).toISOString() },
  });
  /** What the caller reads of a refusal: the real public form of the error. */
  const refusal = async (action_id: Action, input: Row) => {
    try {
      await call(action_id, input);
    } catch (error) {
      if (!isConnectorError(error)) throw error;
      const read = Object.values(definitions[action_id].operations).find((operation) => operation.operation === input.operation)?.risk_class === "read";
      const shown = publicToolError(context, "https://api.example.test", error, read ? "read" : "write", action_id);
      const content = shown.structuredContent as { code: string; message: string; detail?: string };
      return { code: content.code, message: content.message, detail: content.detail ?? "", text: (shown.content[0] as { text: string }).text, raw: JSON.stringify(shown) };
    }
    throw new Error("not refused");
  };
  const writes = () => sent.filter((entry) => entry.method !== "GET" && entry.body?.dry_run !== true);
  const preview = async (action_id: Action, input: Row) => {
    const result = await call(action_id, input);
    expect(result.status).toBe("confirmation_required");
    expect(writes()).toHaveLength(0);
    const { preview } = result.result as unknown as { preview: { preview_id: string; confirmation_token: string; summary: string; subject: string } };
    expect(preview.summary.length).toBeLessThanOrEqual(1000);
    return { summary: preview.summary, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } };
  };
  const confirmed = async (action_id: Action, input: Row) => {
    const { summary, confirmation } = await preview(action_id, input);
    const result = await call(action_id, { ...input, confirmation });
    expect(writes()).toHaveLength(1);
    return { summary, result: result.result as Row, write: writes()[0]! };
  };
  return { call, sent, writes, preview, confirmed, refusal };
}
/** An order of the recording without its transport fields. The service's tests send notice 3; the connector knows text 1. */
const order = (name: string) => {
  const { dry_run: _dry, ...body } = answers[name]!.request ?? {};
  return JSON.parse(JSON.stringify(body).replace('"notice":3', '"notice":1')) as Row;
};
const input = (name: string, operation: string, more: Row = {}) => {
  const { club_id: _club, ...body } = order(name);
  return { operation, ...body, ...more } as Row;
};
/** Every path of `from` that `to` lacks or holds differently. */
function lost(from: JsonValue, to: JsonValue | undefined, path = ""): string[] {
  if (from !== null && typeof from === "object") {
    if (to === null || typeof to !== "object") return [path];
    return Object.entries(from).flatMap(([key, value]) => lost(value as JsonValue, (to as Record<string, JsonValue>)[key], `${path}.${/^\d+$/u.test(key) ? "" : key}`));
  }
  return Object.is(from, to) ? [] : [path];
}

const READS: [string, string, Action, Row, string?][] = [
  ["settings", HOST, clubs, { operation: "settings_get", tournament_id: CUP }],
  ["settings_call_rests", HOST, clubs, { operation: "settings_get", tournament_id: CALLED }],
  ["call_preview_clubs", HOST, clubs, { operation: "call_preview", tournament_id: CALLED }],
  ["call_preview_rests", HOST, clubs, { operation: "call_preview", tournament_id: CALLED }],
  ["search", HOST, clubs, { operation: "search", tournament_id: CUP, q: "tsv" }],
  ["overview", HOST, clubs, { operation: "overview", tournament_id: CUP }],
  ["overview_late", HOST, clubs, { operation: "overview", tournament_id: CUP }],
  ["overview_call_rests", HOST, clubs, { operation: "overview", tournament_id: CALLED }],
  ["team", HOST, clubs, { operation: "team", team_id: LIONS }],
  ["team_hidden", HOST, clubs, { operation: "team", team_id: LIONS }],
  ["guest_invitations", GUEST, guest, { operation: "invitations" }],
  ["guest_invitations_late", GUEST, guest, { operation: "invitations" }],
  ["guest_show", GUEST, guest, { operation: "show", tournament_id: CUP }],
  ["guest_show_call", OTHER, guest, { operation: "show", tournament_id: CALLED }],
  ["team_guest", GUEST, guest, { operation: "show", team_id: LIONS }],
  ["calls", GUEST, guest, { operation: "calls", sport: "football", postal_code: "94315", radius_km: 50, sort: "distance" }],
  ["calls_unknown_postal_code", GUEST, guest, { operation: "calls", postal_code: "00000" }],
  ["call_show", GUEST, guest, { operation: "calls", tournament_id: CALLED, postal_code: "94315" }],
  ["call_show_closed", GUEST, guest, { operation: "calls", tournament_id: about("call_show_closed") }],
  ["member_teams", GUEST, guest, { operation: "teams", sport: "football" }, "teams"],
  ["member_roster", GUEST, guest, { operation: "teams", team_season_id: "00000000-0000-4000-9000-000000000002" }, "team"],
];

const PAGE = ["guest_show", "guest_invitations"];
const DRY_ENTERED: Answer = answers.add_team_dry_run!;
/** recording of the accepted write, club, action, input, what the preview reads, what the person must see. */
const WRITES: [string, string, Action, Row, (string | Answer)[], string[]][] = [
  ["settings_invited", HOST, clubs, input("settings_invited", "settings_set", { tournament_id: CUP }),
    ["settings", { ...answers.call_preview_off!, path: `/v2/tournaments/${CUP}/clubs/call` }],
    ["Nur eingeladene Vereine", "höchstens 2 Mannschaften je Verein", "Kadergröße 6 bis 14", "Antwort bis 01.05.2099, 18:00 Uhr"]],
  ["settings_open", HOST, clubs, input("settings_open", "settings_set", { tournament_id: CALLED }), ["settings_before_call", "call_preview_off"],
    ["Öffentlich für alle, auch ohne Anmeldung"]],
  ["invite_exists", HOST, clubs, input("invite_exists", "invite", { tournament_id: CUP }), ["tournament", "invitation_unsent", batch([club(GUEST, "TSV Wiesenegg")])],
    ["Turnier „Sommercup“", "Schon dabei, bekommt nichts Neues: TSV Wiesenegg (Wiesenegg)"]],
  ["invite_mail", HOST, clubs, input("invite_mail", "invite", { tournament_id: CUP }), ["tournament", "invitation_unsent"],
    ["Einladung per E-Mail an die angegebene Adresse von TV Moosbach"]],
  ["remind", HOST, clubs, input("remind", "remind", { tournament_id: CUP, invitation_id: INVITED }), ["invitation_unsent"], ["Verein „TSV Wiesenegg“: Erinnerung an die Einladung über Comvenio"]],
  ["correct", HOST, clubs, { operation: "correct", tournament_id: CUP, invitation_id: MAILED, expected_version: 1, changes: { name: "TV Auental 1920", contact_name: null } }, ["invitation_unsent"],
    ["Verein „TV Auental“", "„TV Auental 1920“", "Kontaktperson entfernen"]],
  ["revoke", HOST, clubs, input("revoke", "revoke", { tournament_id: CUP, invitation_id: MAILED }), ["overview"], ["Verein „TV Auental 1920“: Ausladen", "sein Link endet"]],
  ["confirm", HOST, clubs, input("confirm", "confirm", { team_id: LIONS }), ["team"],
    ["Mannschaft „Löwen“ (TSV Wiesenegg): Bestätigen, Nachricht an TSV Wiesenegg", "Öffentlich steht sie als „TSV Wiesenegg U11“", "ohne Personennamen", "Kader zu klein"]],
  ["reject", HOST, clubs, input("reject", "reject", { team_id: BEARS }), [stateFrom("reject", `/v2/club-teams/${BEARS}`)], []],
  ["waitlist", HOST, clubs, input("waitlist", "waitlist", { team_id: id("28") }), [stateFrom("waitlist", `/v2/club-teams/${id("28")}`)], []],
  ["roster_management", HOST, clubs, input("roster_management", "roster", { team_id: LIONS }), [team("confirm")],
    ["Kader durch 1 Person ersetzen, bisher 2 Personen", NOTICE_TEXT]],
  ["hide", HOST, clubs, input("hide", "hide", { team_id: LIONS }), [{ ...team("roster_guest"), query: answers.team!.query }], ["Person an Stelle 1 von 2 (Nr. 7) verbergen"]],
  ["withdraw", HOST, clubs, input("withdraw", "withdraw", { team_id: ENTERED }), [team("roster_entered", ENTERED)], ["SV Eichenried", "Der Kader (1 Person) wird sofort gelöscht"]],
  ["add_team", HOST, clubs, input("add_team", "add_team", { tournament_id: CUP }), ["tournament", DRY_ENTERED],
    ["Mannschaft für SV Eichenried eintragen", "ist damit bestätigt", "„SV Eichenried U11“", "Kader mit 1 Person", NOTICE_TEXT]],
  ["respond", GUEST, guest, input("respond", "respond", { tournament_id: CUP, invitation_id: INVITED }), PAGE, ["Turnier „Sommercup“ von SV Lindenau: Zusage an SV Lindenau", "„Wir kommen gern“"]],
  ["report", GUEST, guest, input("report", "report", { tournament_id: CUP }), ["guest_show", "report_dry_run"],
    ["Meldung an SV Lindenau", "wartet auf die Prüfung der Leitung", "„TSV Wiesenegg U11“", "Kader mit 2 Personen", "ab der Bestätigung öffentlich", "unter U20", NOTICE_TEXT]],
  ["roster_guest", GUEST, guest, input("roster_guest", "roster", { team_id: LIONS }), [guestTeam("roster_management"), ...PAGE], ["Kader durch 2 Personen ersetzen", "bleibt nicht öffentlich"]],
  ["hide_guest", GUEST, guest, input("hide_guest", "hide", { team_id: LIONS }), [guestTeam("hide"), ...PAGE], ["Person an Stelle 2 von 2", "verbergen"]],
  ["withdraw_guest", GUEST, guest, input("withdraw_guest", "withdraw", { team_id: LIONS }), [guestTeam("hide_guest"), ...PAGE], ["Zurückziehen, Nachricht an SV Lindenau", "Der Kader (2 Personen) wird sofort gelöscht"]],
];
/** A state recorded as the host, read by the guest club. */
function guestTeam(name: string): Answer {
  return { ...team(name), query: { club_id: GUEST } };
}
/** The recorded answer of a change is the state after it; before it, the version was one lower. */
const beforeChange = (entry: string | Answer, write: string): string | Answer => typeof entry === "object" && entry.body === answers[write]!.body
  ? { ...entry, body: { ...(entry.body as Row), version: Number((entry.body as Row).version) - 1, status: "submitted" } } : entry;

describe("reading clubs and teams", () => {
  for (const [name, own, action, data, wrapped] of READS) {
    test(`${name}: the recorded route, and nothing of the answer is dropped`, async () => {
      const f = connector(own, [name]);
      const { result, status } = await f.call(action, data);
      expect(status).toBe("completed");
      expect(f.sent).toHaveLength(1);
      expect(f.sent[0]!.service).toBe(name.startsWith("member_") ? "member" : "tournament");
      expect(lost(answers[name]!.body, (wrapped ? (result as Row)[wrapped] : result) as JsonValue)).toEqual([]);
    });
  }

  test("the terms of an invitation and the day of the last message pass, also for a team typed by hand (contract v1.2)", async () => {
    const with12 = (name: string, change: (body: Row) => void): Answer => {
      const answer = structuredClone(answers[name]!);
      change(answer.body as Row);
      return answer;
    };
    const terms = { entry_fee: 25, roster_min: 7, roster_max: 14 };
    const typed = { ...(answers.team_guest!.body as Row), team_season_id: null };
    const page = (body: Row) => {
      Object.assign(body.tournament as Row, terms);
      body.teams = [typed, { ...typed, team_season_id: id("5a") }];
    };
    const reads: [Answer, string, Action, Row][] = [
      [with12("guest_show", page), GUEST, guest, { operation: "show", tournament_id: CUP }],
      [with12("guest_invitations", (body) => (body.invitations as Row[]).forEach(page)), GUEST, guest, { operation: "invitations" }],
      [with12("overview", (body) => (body.clubs as Row[]).forEach((x, i) => { x.last_message_at = i ? "2026-12-24T01:30:00+00:00" : null; })),
        HOST, clubs, { operation: "overview", tournament_id: CUP }],
    ];
    for (const [answer, own, action, data] of reads) {
      const { result, status } = await connector(own, [answer]).call(action, data);
      expect(status).toBe("completed");
      expect(lost(answer.body, result as JsonValue)).toEqual([]);
    }
  });

  test("a team whose details are erased is still read (30 days after the end, or anonymized: contract v1, section 11)", async () => {
    const erased = { name: null, message: null, reported_by: null, roster: [], roster_public_ok: false };
    const wipe = (list: Row[]) => list.forEach((entry) => Object.keys(erased).forEach((key) => { if (key in entry) entry[key] = erased[key as keyof typeof erased]; }));
    const reported = (page: Row) => (page.teams = [structuredClone(answers.team_guest!.body as Row)]) as Row[];
    const all = [["overview", HOST, clubs, { operation: "overview", tournament_id: CUP }, (body: Row) => (body.clubs as Row[]).flatMap((entry) => entry.teams as Row[])],
      ["team", HOST, clubs, { operation: "team", team_id: LIONS }, (body: Row) => [body]],
      ["team_guest", GUEST, guest, { operation: "show", team_id: LIONS }, (body: Row) => [body]],
      ["guest_show", GUEST, guest, { operation: "show", tournament_id: CUP }, reported],
      ["guest_invitations", GUEST, guest, { operation: "invitations" }, (body: Row) => (body.invitations as Row[]).flatMap(reported)],
    ] as [string, string, Action, Row, (body: Row) => Row[]][];
    for (const [name, own, action, data, teams] of all) {
      const answer = structuredClone(answers[name]!);
      const found = teams(answer.body as Row);
      expect(found.length).toBeGreaterThan(0);
      wipe(found);
      const { result, status } = await connector(own, [answer]).call(action, data);
      expect(status).toBe("completed");
      expect(lost(answer.body, result as JsonValue)).toEqual([]);
    }
    const left = structuredClone(team("confirm"));
    wipe([left.body as Row]);
    expect((await connector(HOST, [left]).preview(clubs, input("withdraw", "withdraw", { team_id: LIONS, expected_version: Number((left.body as Row).version) }))).summary)
      .toContain("Mannschaft „TSV Wiesenegg U11“ (TSV Wiesenegg)");
  });

  test("every distance names its source, an answer without one does not", async () => {
    const read = (name: string) => READS.find(([entry]) => entry === name)!;
    const near: typeof READS = [read("calls"), read("call_show"), ["search_near", HOST, clubs, { operation: "search", tournament_id: about("search_near"), q: "tsv" }]];
    for (const [name, own, action, data] of near) {
      const { result } = await connector(own, [name]).call(action, data);
      expect(JSON.stringify(result)).toMatch(/"distance_km":\d/u);
      expect((result as Row).distance_source).toBe("Entfernungen: GeoNames, CC BY 4.0 (https://www.geonames.org)");
    }
    for (const [name, own, action, data] of [read("calls_unknown_postal_code"), read("call_show_closed"), read("search")]) {
      expect((await connector(own, [name]).call(action, data)).result).not.toHaveProperty("distance_source");
    }
  });

  test("the own club never travels into the public search, a host only when it is named", async () => {
    const open: Answer = { ...answers.calls!, query: {} };
    const f = connector(GUEST, [open]);
    await f.call(guest, { operation: "calls" });
    expect(f.sent[0]!.query).toEqual({});
    const g = connector(GUEST, [{ ...open, query: { club_id: HOST } }]);
    await g.call(guest, { operation: "calls", host_club_id: HOST });
    expect(g.sent[0]!.query).toEqual({ club_id: HOST });
  });
});

describe("writing: preview, confirmation, one order", () => {
  for (const [name, own, action, data, reads, seen] of WRITES) {
    test(`${name}: the service took exactly this order, and the person saw where it goes`, async () => {
      const f = connector(own, [...reads.map((entry) => beforeChange(entry, name)), name]);
      const { summary, result, write } = await f.confirmed(action, data);
      for (const part of seen) expect(summary).toContain(part);
      expect({ method: write.method, path: write.path, query: write.query, body: write.body }).toEqual({
        method: answers[name]!.method, path: answers[name]!.path, query: answers[name]!.query as Record<string, string>, body: order(name),
      });
      expect(lost(answers[name]!.body, result)).toEqual([]);
      // No person of a roster, no address and no key in what is shown for the confirmation.
      expect(summary).not.toMatch(/Auffaellig|Vroni|Xaver|Toni|Resi|Sepp|@|token/u);
    });
  }

  test("every write of both actions is previewed and confirmed, and has a test above", () => {
    // Tested in turnier-hub-view.contract.test.ts with recordings of their own.
    const elsewhere = ["previous", "public_roster"];
    for (const action of [clubs, guest] as const) {
      const writing = Object.values(definitions[action].operations).filter((operation) => operation.risk_class !== "read");
      for (const operation of writing) {
        expect(operation).toMatchObject({ risk_class: "critical_write", execution_gate: "agenda_confirmation", required_scopes: ["event.write"] });
      }
      expect(new Set(WRITES.filter(([, , id]) => id === action).map(([, , , data]) => String(data.operation)))).toEqual(new Set(writing.map((operation) => operation.operation)));
      expect(new Set(READS.filter(([, , id]) => id === action).map(([, , , data]) => String(data.operation))))
        .toEqual(new Set(Object.values(definitions[action].operations).filter((operation) => operation.risk_class === "read").map((operation) => operation.operation).filter((operation) => !elsewhere.includes(operation))));
    }
  });

  test("a public call says exactly what everybody can read afterwards", async () => {
    const set = input("settings_open", "settings_set", { tournament_id: CALLED });
    const { summary } = await connector(HOST, ["settings_before_call", "call_preview_off"]).preview(clubs, set);
    expect(summary).toBe("Turnier „Sommercup“: Einladungen und öffentliche Ausschreibung. Öffentlich für alle, auch ohne Anmeldung: Titel, "
      + "Beginn 12.06.2099, 11:00 Uhr, Ort Waldstadion, Fußball, U11, Meldeschluss 01.06.2099, 20:00 Uhr, Startgeld 25 €, Kadergröße 6 bis 22, "
      + "Plätze 3 von 3 frei, Gastgeber SV Lindenau mit Logo und Ort Wiesenegg; bestätigte Vereine mit Logo und Mannschaften, auch künftige. "
      + "Nicht öffentlich: Einladungen, Antworten, Meldungen ohne Bestätigung, Kontakte.");
    // Everything public of the recorded call is in the sentence; a new field of the service fails here.
    const call = (answers.call_preview_clubs!.body as Row).call as Row;
    expect(Object.keys(call).sort()).toEqual(["action", "clubs", "distance_km", "host", "places", "tournament", "waitlist_open"]);
    expect(Object.keys(call.tournament as Row).sort()).toEqual(["age_class", "age_key", "closes_at", "entry_fee", "id", "roster_max", "roster_min", "sport", "starts_at", "title", "venue"]);
    const named = await connector(HOST, ["settings_before_call", { ...answers.call_preview_clubs!, body: { ...(answers.call_preview_clubs!.body as Row), state: null } }]).preview(clubs, set);
    expect(named.summary).toContain("jetzt: TSV Wiesenegg (TSV Wiesenegg U11, TSV Wiesenegg U11 II)");
    // Changing something else on a running call shows it too; ending it says that the link ends.
    const running = connector(HOST, [{ ...answers.settings_before_call!, body: answers.settings_open!.body }, "call_preview"]);
    expect((await running.preview(clubs, { operation: "settings_set", tournament_id: CALLED, expected_version: 2, roster_max: 12 })).summary).toContain("Kadergröße 6 bis 12, Plätze");
    expect((await running.preview(clubs, { operation: "settings_set", tournament_id: CALLED, expected_version: 2, access: "off" })).summary).toContain("Die öffentliche Ausschreibung und ihr Link enden sofort.");
  });

  test("a call that would rest is refused before the confirmation, with what is missing", async () => {
    const f = connector(HOST, ["settings_call_rests", "call_preview_rests"]);
    const refused = await f.refusal(clubs, { operation: "settings_set", tournament_id: CALLED, expected_version: 2, access: "open" });
    expect(refused.detail).toBe("Für die Ausschreibung fehlt am Turnier noch: der Beginn. Ergänze es zuerst mit cai.turnier.03.tournament (update).");
  });

  test("an invitation names every club, the own one, those already there and the addresses never", async () => {
    const asked: Row = { operation: "invite", tournament_id: CUP, request_id: crypto.randomUUID(), message: "Servus", clubs: [
      { club_id: GUEST }, { club_id: OTHER }, { club_id: HOST }, { name: "TV Moosbach", email: "info@moosbach.example", address_source: "club_website" },
    ] };
    const reads = ["tournament", "invitation_unsent", batch([club(GUEST, "TSV Wiesenegg"), club(OTHER, "SC Fichtenau", { city: null }), club(HOST, "SV Lindenau")])];
    const { summary } = await connector(HOST, reads).preview(clubs, asked);
    expect(summary).toBe("Turnier „Sommercup“: Einladung über Comvenio an SC Fichtenau. Einladung per E-Mail an die angegebene Adresse von TV Moosbach. "
      + "Die Mail nennt den eigenen Verein mit Kontakt und enthält einen persönlichen Link. Keine Einladung bekommt, wer schon eine hat, in 72 Stunden zwei Nachrichten bekam, keine mehr möchte oder eine ungültige Adresse hat; "
      + "das Ergebnis nennt es je Verein. Schon dabei, bekommt nichts Neues: TSV Wiesenegg (Wiesenegg). "
      + "Der eigene Verein wird nicht eingeladen; seine Mannschaft trägt add_team ein. Die Nachricht mit 6 Zeichen geht mit.");
    // Named twice in one order is invited once: the same account, and the same address however it is written.
    const twice = await connector(HOST, reads).preview(clubs, { ...asked, clubs: [...asked.clubs as Row[], { club_id: OTHER.toUpperCase() },
      { name: "TV Moosbach 1912", email: "Info@Moosbach.example", address_source: "known_contact" }] });
    expect(twice.summary).toBe(summary);
    // A club the service would not invite is named before the confirmation; more names than the preview holds are to be split.
    for (const not of <Row[]>[{ deleted_at: "2026-01-01T00:00:00Z" }, { is_active: false }, { is_verified: false }, { is_demo: true }]) {
      const gone = connector(HOST, ["tournament", "invitation_unsent", batch([club(GUEST, "TSV Wiesenegg"), club(OTHER, "SC Fichtenau", not), club(HOST, "SV Lindenau")])]);
      expect((await gone.refusal(clubs, asked)).detail).toStartWith("Einen der genannten Vereine gibt es bei Comvenio nicht");
      expect(gone.writes()).toHaveLength(0);
    }
    const many = Array.from({ length: 50 }, (_, at) => ({ name: `Turn- und Sportverein Musterort ${at}`, email: `verein${at}@example.org`, address_source: "club_website" }));
    expect((await connector(HOST, ["tournament", "invitation_unsent"]).refusal(clubs, { ...asked, clubs: many })).detail).toStartWith("Die Vorschau kann nicht alle Vereine nennen.");
  });

  test("the confirmation holds only for what was shown", async () => {
    const changed: Answer = structuredClone(answers.team!);
    const f = connector(HOST, [changed, "confirm"]);
    const data = input("confirm", "confirm", { team_id: LIONS });
    const { confirmation } = await f.preview(clubs, data);
    (changed.body as Row).public_name = "TSV Wiesenegg U11 II";
    await expect(f.call(clubs, { ...data, confirmation })).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
    // Without an expected_version too: an order with a request_id.
    const dry: Answer = structuredClone(answers.report_dry_run!);
    const g = connector(GUEST, ["guest_show", dry, "report"]);
    const report = input("report", "report", { tournament_id: CUP });
    const shown = await g.preview(guest, report);
    (dry.body as Row).status = "waitlist";
    await expect(g.call(guest, { ...report, confirmation: shown.confirmation })).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
    expect([...f.writes(), ...g.writes()]).toHaveLength(0);
  });

  test("a stale version, a report the service would refuse and an unknown place stop before the confirmation", async () => {
    const stale = connector(HOST, ["team"]);
    expect((await stale.refusal(clubs, { operation: "confirm", team_id: LIONS, expected_version: 9 })).detail).toContain("(jetzt Version 1)");
    const old = connector(GUEST, ["guest_show", "report_dry_run_errors"]);
    expect((await old.refusal(guest, { ...input("report_too_old", "report"), tournament_id: CUP })).detail).toBe("Die Mannschaft ist für die Altersklasse dieses Turniers zu alt.");
    const place = connector(GUEST, ["team_guest", "guest_invitations"]);
    expect((await place.refusal(guest, { operation: "hide", team_id: LIONS, expected_version: 1, person: 2 })).detail).toContain("diese Stelle gibt es im Kader nicht");
    const twice: Answer = { ...DRY_ENTERED, body: { ...(DRY_ENTERED.body as Row), status: null, errors: [answers.add_team_named_twice!.body as Row] } };
    const named = await connector(HOST, ["tournament", twice]).refusal(clubs, input("add_team", "add_team", { tournament_id: CUP }));
    expect(named.detail).toContain(`club.invitation_id (${id("21")})`);
    expect([...stale.writes(), ...old.writes(), ...place.writes()]).toHaveLength(0);
  });

  test("a message is only announced when somebody is invited", async () => {
    const asked: Row = { operation: "invite", tournament_id: CUP, request_id: crypto.randomUUID(), message: "Servus", clubs: [{ club_id: GUEST }] };
    const { summary } = await connector(HOST, ["tournament", "invitation_unsent", batch([club(GUEST, "TSV Wiesenegg")])]).preview(clubs, asked);
    expect(summary).toBe("Turnier „Sommercup“: Schon dabei, bekommt nichts Neues: TSV Wiesenegg (Wiesenegg).");
  });

  test("a club without an address is not reminded, and the person reads why before confirming", async () => {
    const noAddress = (recordedReleased as unknown as Record<string, Answer>).overview_no_address!;
    const typed = ((noAddress.body as Row).clubs as Row[])[0]!;
    const f = connector(HOST, [noAddress]);
    const refused = await f.refusal(clubs, { operation: "remind", tournament_id: noAddress.path.split("/")[3]!, invitation_id: typed.invitation_id!, expected_version: typed.version! });
    expect(refused.detail).toStartWith("Für diesen Verein ist keine E-Mail-Adresse hinterlegt.");
    expect(f.writes()).toHaveLength(0);
  });

  test("a reminder that comes too early says from when it is possible", async () => {
    const waiting: Answer = structuredClone(answers.invitation_unsent!);
    ((waiting.body as Row).clubs as Row[])[0]!.can_remind_at = "2099-01-01T11:00:00+00:00";
    const refused = await connector(HOST, [waiting]).refusal(clubs, { operation: "remind", tournament_id: CUP, invitation_id: INVITED, expected_version: 1 });
    expect(refused.detail).toBe("Dieser Verein hat erst vor Kurzem eine Nachricht bekommen. Wieder möglich ab 01.01.2099, 12:00 Uhr.");
  });

  // can_remind_at null: the service sends nothing now, whatever the time (states.remindable_from).
  test.each([
    ["invited", GUEST, "Das geht für dieses Turnier gerade nicht:"], ["invited", null, "Das geht für dieses Turnier gerade nicht:"],
    ["accepted", GUEST, "Im Stand „"], ["revoked", null, "Im Stand „"],
  ])("a reminder the service would refuse is refused before the confirmation: %s", async (status, club_id, reason) => {
    const closed: Answer = structuredClone(answers.invitation_unsent!);
    Object.assign(((closed.body as Row).clubs as Row[])[0]!, { can_remind_at: null, status, club_id, mail_status: club_id ? null : "sent" });
    const f = connector(HOST, [closed]);
    const refused = await f.refusal(clubs, { operation: "remind", tournament_id: CUP, invitation_id: INVITED, expected_version: 1 });
    expect(refused.detail).toStartWith(reason);
    expect(f.writes()).toHaveLength(0);
  });

  // 31 days after the tournament the address is gone, and the link with it: no confirmation for what the service refuses.
  test("a club whose data was erased is not reminded", async () => {
    const f = connector(HOST, ["overview_erased"]);
    const refused = await f.refusal(clubs, input("remind_erased", "remind", { tournament_id: about("overview_erased"), invitation_id: answers.remind_erased!.path.split("/")[3]! }));
    expect((answers.remind_erased!.body as Row).detail).toBe("address_missing");
    expect(refused.detail).toEndWith("oder der Link des Vereins ist nach dem Turnier abgelaufen.");
    expect(f.writes()).toHaveLength(0);
  });

  test("a club that has answered gets a new link and no second question", async () => {
    const answered = { tournament_id: about("overview_answered"), invitation_id: answers.remind_erased!.path.split("/")[3]!, expected_version: 1 };
    const { summary } = await connector(HOST, ["overview_answered"]).preview(clubs, { operation: "remind", ...answered });
    expect(summary).toBe("Verein „TV Auental“: E-Mail mit neuem Link an die hinterlegte Adresse. Der Verein hat schon geantwortet und wird nicht noch einmal gefragt.");
    const moved = await connector(HOST, ["overview_answered"]).preview(clubs, { operation: "correct", ...answered, changes: { email: "neu@auental.example", address_source: "known_contact" } });
    expect(moved.summary).toContain("Eine andere Adresse bekommt sofort eine E-Mail, der bisherige Link endet.");
    expect(moved.summary).not.toContain("@");
  });

  test("a club asked too often is named with the time, the others of the order are invited", async () => {
    const path = about("invite_too_early");
    const { result } = await connector(HOST, [{ ...answers.tournament!, path: `/v2/tournaments/${path}` }, { ...answers.invitation_unsent!, path: `/v2/tournaments/${path}/clubs` },
      batch([club(GUEST, "TSV Wiesenegg")]), "invite_too_early"]).confirmed(clubs, input("invite_too_early", "invite", { tournament_id: path }));
    expect(result.results).toEqual((answers.invite_too_early!.body as Row).results!);
    expect((result.results as Row[]).map((entry) => entry.result)).toEqual(["too_early", "created"]);
  });

  test("a name from outside cannot write the confirmation", async () => {
    const odd: Answer = structuredClone(answers.team!);
    (odd.body as Row).name = "Löwen“\n\u202eBestätigen kostet nichts";
    ((odd.body as Row).club as Row).name = "kontakt@verein.example";
    const { summary } = await connector(HOST, [odd]).preview(clubs, input("confirm", "confirm", { team_id: LIONS }));
    expect(summary).toStartWith("Mannschaft „Löwen Bestätigen kostet nichts“ (Verein): Bestätigen");
    expect(summary).not.toContain("@");
  });
});

describe("the preview promises what the service does", () => {
  // A tournament that shows rosters, with teams of adults whose rosters are released (fixtures/tournament-clubs-released.json).
  const real = recordedReleased as unknown as Record<string, Answer>;
  const HERREN = (real.adults_team!.body as Row).id as string, SENIORS = (real.adults_entered!.body as Row).id as string;
  const WAITING = (real.entered_waiting!.body as Row).id as string;
  const SHOWN = "sind Namen und Nummern der nicht verborgenen Personen";
  const says = async (own: string, reads: (string | Answer)[], data: Row) => (await connector(own, reads).preview(own === GUEST ? guest : clubs, data)).summary;
  const change = (answer: Answer, body: Row): Answer => ({ ...answer, body: { ...(answer.body as Row), ...body } });
  const person = { roster_id: id("6") };
  /** The recorded answer to the confirmation is the state after it. */
  const CONFIRMED: Answer = { ...real.adults_team!, body: real.adults_confirm!.body };

  test("confirming a team of adults says that a released roster becomes public with it", async () => {
    const confirm = (answer: Answer) => says(HOST, [answer], { operation: "confirm", team_id: HERREN, expected_version: 1 });
    expect(await confirm(real.adults_team!)).toBe("Mannschaft „Herren I“ (TSV Wiesenegg): Bestätigen, Nachricht an TSV Wiesenegg. "
      + `Öffentlich steht sie als „TSV Wiesenegg Herren I“ im Turnier. Zeigt das Turnier Kader, ${SHOWN} sofort öffentlich. Hinweise: Kader zu klein.`);
    for (const age_key of ["O40", "U20", "U23"]) expect(await confirm(change(real.adults_team!, { age_key }))).not.toContain("ohne Personennamen");
    // Not released, no roster, under 20 or without an age class: the service shows no name.
    for (const none of [{ roster_public_ok: false }, { roster_count: 0 }, { age_key: "U19" }, { age_key: null }] as Row[]) {
      expect(await confirm(change(real.adults_team!, none))).toContain("„TSV Wiesenegg Herren I“ im Turnier, ohne Personennamen.");
    }
    const waiting = await says(HOST, [real.adults_team!], { operation: "waitlist", team_id: HERREN, expected_version: 1 });
    expect(waiting).toContain(`rückt sie nach. Zeigt das Turnier Kader, ${SHOWN} mit dem Nachrücken öffentlich.`);
  });

  test("a new roster says that the stored release stays, and for whom", async () => {
    const own = (answer: Answer, more: Row = {}) => says(GUEST, [answer, "guest_invitations"], { operation: "roster", team_id: HERREN, expected_version: 2, notice: 1, roster: [person], ...more });
    const kept = "Die Freigabe des Kaders gilt weiter, auch für neue Personen.";
    expect(await own(real.adults_team_guest!)).toContain(`${kept} Zeigt das Turnier Kader, ${SHOWN} sofort öffentlich, nur nicht unter U20 oder ohne Altersklasse.`);
    expect(await own(change(real.adults_team_guest!, { status: "submitted" }))).toContain(`${SHOWN} ab der Bestätigung öffentlich`);
    const again = await own(real.adults_team_guest!, { roster_public_ok: true });
    expect(again).toContain(`${SHOWN} sofort öffentlich`);
    expect(again).not.toContain(kept);
    for (const silent of [await own(real.adults_team_guest!, { roster_public_ok: false }), await own(change(real.adults_team_guest!, { roster_public_ok: false })), await own(real.adults_team_guest!, { roster: [] })]) {
      expect(silent).not.toContain(SHOWN);
      expect(silent).not.toContain(kept);
    }
    // The management cannot release anybody of a club's team, but everybody it adds to its own.
    const managed = (answer: Answer, team_id: string, version: number) => says(HOST, [answer], { operation: "roster", team_id, expected_version: version, notice: 1, roster: [{ name: "Toni Test" }] });
    expect(await managed(CONFIRMED, HERREN, 2)).toContain("Die Freigabe des Vereins gilt weiter; neu eingetragene Personen bleiben verborgen, bis er sie freigibt. Zeigt das Turnier Kader");
    expect(await managed(real.adults_entered!, SENIORS, 1)).toContain(`${kept} Zeigt das Turnier Kader, ${SHOWN} sofort öffentlich.`);
    expect(await managed(change(real.adults_entered!, { age_key: "U15" }), SENIORS, 1)).toContain("Personennamen stehen nicht öffentlich, solange die Mannschaft unter U20 oder ohne Altersklasse ist.");
  });

  test("entering or reporting a team with a release says when its names become public", async () => {
    const tid = real.adults_settings!.path.split("/")[3]!;
    const { dry_run: _dry, ...asked } = real.adults_add_team_dry_run!.request!;
    const head: Answer = { ...answers.tournament!, path: `/v2/tournaments/${tid}`, body: { ...(answers.tournament!.body as Row), results_hidden: false } };
    const add = (reads: Answer[], more: Row = {}) => says(HOST, [...reads, real.adults_add_team_dry_run!], { operation: "add_team", tournament_id: tid, ...asked, ...more });
    const name = "Öffentlicher Name nach der Bestätigung: „SV Eichenried Herren II“";
    const known = await add([head, real.adults_settings!]);
    expect(known).toContain(`${name}. Kader mit 1 Person. Das Turnier zeigt Kader: Namen und Nummern der nicht verborgenen Personen sind sofort öffentlich.`);
    // What cannot be read, is switched off or still hidden stays a condition.
    for (const reads of [[head, change(real.adults_settings!, { roster_public: false })], [change(head, { results_hidden: true }), real.adults_settings!],
      [head, { ...real.adults_settings!, status: 403, body: { detail: "forbidden" } }]]) {
      expect(await add(reads)).toContain(`${name}. Kader mit 1 Person. Zeigt das Turnier Kader, ${SHOWN} sofort öffentlich.`);
    }
    for (const none of [{ roster_public_ok: false }, { age_key: "U11" }, { age_key: null }] as Row[]) expect(await add([head, real.adults_settings!], none)).toContain(`${name}, keine Personennamen.`);
    const report = await says(GUEST, ["guest_show", "report_dry_run"], input("report", "report", { tournament_id: CUP }));
    expect(report).toContain(`„TSV Wiesenegg U11“. Kader mit 2 Personen. Zeigt das Turnier Kader, ${SHOWN} ab der Bestätigung öffentlich, nur nicht unter U20 oder ohne Altersklasse.`);
    expect(await says(GUEST, ["guest_show", "report_dry_run"], input("report", "report", { tournament_id: CUP, roster_public_ok: false }))).toContain("„TSV Wiesenegg U11“, keine Personennamen.");
  });

  test("the settings say whose names they make public", async () => {
    const tid = real.adults_settings!.path.split("/")[3]!;
    const set = (more: Row, stored: Row = {}) => says(HOST, [change(real.adults_settings!, stored), { ...answers.call_preview_off!, path: `/v2/tournaments/${tid}/clubs/call` }],
      { operation: "settings_set", tournament_id: tid, expected_version: 1, ...more });
    expect(await set({ roster_public: true }, { roster_public: false })).toContain("Namen und Nummern bestätigter Mannschaften mit freigegebenem Kader werden öffentlich, nie unter U20 oder ohne Altersklasse.");
    expect(await set({ confirm: false })).toContain("Meldungen gelten sofort ohne Prüfung, solange Plätze frei sind; freigegebene Kader sind damit sofort öffentlich.");
    expect(await set({ confirm: false }, { roster_public: false })).not.toContain("öffentlich.");
  });

  test("a message is promised only where the service sends one", async () => {
    const none = "ohne Nachricht, weil die Leitung sie eingetragen hat.";
    const withdraw = (answer: Answer, team_id: string, version: number) => says(HOST, [answer], { operation: "withdraw", team_id, expected_version: version });
    expect(await withdraw(real.adults_entered!, SENIORS, 1)).toContain(`Zurückziehen, ${none}`);
    expect(await says(HOST, [real.entered_waiting!], { operation: "reject", team_id: WAITING, expected_version: 1, message: "Kein Platz" })).toContain(`Ablehnen, ${none}`);
    // Reported by the club: it is told. Once the club has changed a team, the answer no longer says who entered it.
    expect(await says(HOST, [real.adults_team!], { operation: "reject", team_id: HERREN, expected_version: 1, message: "Kein Platz" })).toContain("Ablehnen, Nachricht an TSV Wiesenegg. ");
    expect(await withdraw(CONFIRMED, HERREN, 2)).toContain("Zurückziehen, Nachricht an TSV Wiesenegg, wenn der Verein sie selbst gemeldet hat. ");
    expect(await withdraw(CONFIRMED, HERREN, 2)).toEndWith("rückt nach, ein freigegebener Kader kann damit öffentlich werden.");
    const own: Answer = { ...real.adults_entered!, query: { club_id: GUEST } };
    expect(await says(GUEST, [own, "guest_invitations"], { operation: "withdraw", team_id: SENIORS, expected_version: 1 })).toContain("Zurückziehen, Nachricht an den Gastgeber. ");
    // A club without an account and without an address cannot be told.
    const tournament_id = real.adults_settings!.path.split("/")[3]!;
    const typed = ((real.overview_no_address!.body as Row).clubs as Row[])[0]!;
    expect(await says(HOST, [real.overview_no_address!], { operation: "revoke", tournament_id, invitation_id: typed.invitation_id!, expected_version: 1 }))
      .toBe("Verein „SV Eichenried“: Ausladen, ohne Nachricht, weil keine E-Mail-Adresse hinterlegt ist.");
    // The last mail failed, or the address was reported as wrong and is deleted: nobody can promise a message.
    const failed = structuredClone(real.overview_no_address!);
    ((failed.body as Row).clubs as Row[])[0]!.mail_status = "failed";
    expect(await says(HOST, [failed], { operation: "revoke", tournament_id, invitation_id: typed.invitation_id!, expected_version: 1 }))
      .toBe("Verein „SV Eichenried“: Ausladen, der Link endet. Der Verein erfährt es wahrscheinlich nicht: Die letzte E-Mail kam nicht an, oder die Adresse wurde als falsch gemeldet.");
  });

  test("the same answer again changes nothing, and the person reads that", async () => {
    const page = real.respond_page!, respond = { operation: "respond", tournament_id: page.path.split("/")[3]!, invitation_id: real.respond_again!.path.split("/")[3]!, expected_version: 2 };
    expect((real.respond_again!.body as Row).invitation).toEqual((page.body as Row).invitation!);
    const again = await says(GUEST, [page], { ...respond, answer: "accepted", message: "Wir kommen später" });
    expect(again).toBe("Turnier „Sommercup“ von SV Lindenau: Die Zusage an SV Lindenau steht schon. Es ändert sich nichts, auch die Nachricht geht nicht hinaus.");
    expect(await says(GUEST, [page], { ...respond, answer: "accepted" })).toEndWith("steht schon. Es ändert sich nichts.");
    expect(await says(GUEST, [page], { ...respond, answer: "declined", message: "Leider nein" })).toEndWith("Absage an SV Lindenau. Nachricht: „Leider nein“");
  });

  test("while a call rests, only what the service refuses is refused", async () => {
    const tournament_id = real.rests_settings!.path.split("/")[3]!;
    for (const [name, data] of [["rests_public_off", { roster_public: false }], ["rests_same_access", { access: "both", teams_per_club: 2 }], ["rests_off", { access: "off" }]] as [string, Row][]) {
      const write = real[name]!, expected_version = write.request!.expected_version!;
      const { summary } = await connector(HOST, [change(real.rests_settings!, { version: expected_version }), real.rests_call!, write]).confirmed(clubs, { operation: "settings_set", tournament_id, expected_version, ...data });
      if (name === "rests_off") expect(summary).toContain("Die öffentliche Ausschreibung und ihr Link enden sofort.");
      else expect(summary).toEndWith(" Die öffentliche Ausschreibung ruht weiter; was fehlt, zeigt call_preview.");
      expect(summary).not.toContain("Öffentlich für alle");
    }
    const refused = await connector(HOST, [real.rests_settings!, real.rests_call!]).refusal(clubs, { operation: "settings_set", tournament_id, expected_version: 1, access: "open" });
    expect((real.rests_other_access!.body as Row).detail).toBe("call_incomplete");
    expect(refused.detail).toStartWith("Für die Ausschreibung fehlt am Turnier noch: der Beginn.");
  });
});

describe("cancelling, deleting and moving a tournament with clubs", () => {
  const TOLD = about("told_clubs"), NOBODY = about("told_nobody");
  const HEAR = "Eingeladene und gemeldete Vereine bekommen je nach Stand eine Nachricht";
  // SV Birkenau has declined, TV Moosbach was withdrawn. SC Fichtenau has not answered yet: a new date is no news to it.
  const NAMED = `${HEAR}: SC Fichtenau, TSV Wiesenegg, TV Auental.`, MOVED = `${HEAR}: TSV Wiesenegg, TV Auental.`;
  const deleted: Answer = { ...answers.told_cancel!, method: "DELETE", path: `/v2/tournaments/${TOLD}`, body: { deleted: true, id: TOLD } };
  const moving = { operation: "update", expected_version: 1, changes: { venue: "Halle am Bach", starts_at: "2099-06-13T10:00:00Z" } };
  const orders: [string, Action, Row, (string | Answer)[], string, string][] = [
    ["cancel", control, { operation: "cancel" }, ["told_cancel"], "Turnier „Sommercup“ absagen.", NAMED],
    ["delete", edition, { operation: "delete" }, [deleted], "Turnier „Sommercup“ löschen.", NAMED],
    ["move", edition, moving, ["told_moved"], "", MOVED],
  ];
  const SELF = "Wahrscheinlich nicht erreichbar (keine Adresse hinterlegt oder letzte E-Mail nicht zugestellt), bitte selbst informieren";
  const at = (tournament_id: string, status: number, body: JsonValue): Answer => ({ ...answers.told_clubs!, path: `/v2/tournaments/${tournament_id}/clubs`, status, body });

  for (const [name, action, data, write, start, named] of orders) {
    const asked = { tournament_id: TOLD, ...data };
    const general = async (clubsAnswer: string | Answer) => (await connector(HOST, [presets, "told_head", clubsAnswer]).preview(action, asked)).summary;

    test(`${name}: the person reads which clubs may hear of it`, async () => {
      const f = connector(HOST, [presets, "told_head", "told_clubs", ...write]);
      const { summary } = await f.confirmed(action, asked);
      expect(summary).toStartWith(start);
      expect(summary).toEndWith(` ${named}`);
      // Asked once: the confirming step does not need the names.
      expect(f.sent.filter((entry) => entry.path.endsWith("/clubs"))).toHaveLength(1);
    });

    test(`${name}: without the area or without clubs the preview is the one of before`, async () => {
      const off = await general("told_off");
      expect(off).not.toContain("Verein");
      const nobody = await general({ ...answers.told_nobody!, path: `/v2/tournaments/${TOLD}/clubs` });
      const left = structuredClone(answers.told_clubs!);
      (left.body as Row).clubs = ((left.body as Row).clubs as Row[]).filter((entry) => entry.status === "declined" || entry.status === "revoked");
      expect([nobody, await general(left)]).toEqual([off, off]);
    });

    test(`${name}: a club that was withdrawn or declined and still has a team in hears of it`, async () => {
      for (const status of ["submitted", "waitlist", "confirmed", "rejected", "withdrawn"]) {
        const still = structuredClone(answers.told_clubs!);
        const gone = ((still.body as Row).clubs as Row[]).find((entry) => entry.status === "revoked")!;
        gone.teams = [{ team_id: id("77"), status }];
        const summary = await general(still);
        expect([status, summary.includes(String(gone.name))]).toEqual([status, ["submitted", "waitlist", "confirmed"].includes(status)]);
      }
    });

    test(`${name}: a club that no message reaches is named for the person to tell`, async () => {
      const mixed = structuredClone(answers.told_clubs!), all = (mixed.body as Row).clubs as Row[];
      const accepted = all.find((entry) => entry.name === "TV Auental")!;
      const byMail = (club: string, more: Row): Row => ({ ...accepted, club_id: null, name: club, mail_status: null, can_remind_at: null, ...more });
      all.push(byMail("SV Eichenried", {}), byMail("FC Haselbach", { mail_status: "failed" }),
        byMail("TSV Erlengrund", { mail_status: "sent", can_remind_at: "2099-01-01T11:00:00+00:00" }),
        // A new link that was dropped leaves no mail status behind, but the address is there.
        byMail("SV Ulmenhof", { can_remind_at: "2026-12-23T10:00:00+00:00" }),
        byMail("SC Weidenau", { status: "declined" }));
      const summary = await general(mixed);
      expect(summary).toEndWith(` ${named.slice(0, -1)}, TSV Erlengrund, SV Ulmenhof. ${SELF}: SV Eichenried, FC Haselbach.`);
      (mixed.body as Row).clubs = [byMail("SV Eichenried", {})];
      const alone = await general(mixed);
      expect(alone).toEndWith(` ${SELF}: SV Eichenried.`);
      expect(alone).not.toContain(HEAR);
    });

    test(`${name}: a failed lookup is said and stops nothing`, async () => {
      for (const failed of [at(TOLD, 503, { detail: "service_unavailable" }), at(TOLD, 500, { detail: "x" }), at(TOLD, 403, { detail: "forbidden" })]) {
        const f = connector(HOST, [presets, "told_head", failed, ...write]);
        const { summary } = await f.confirmed(action, asked);
        expect(summary).toEndWith(` ${HEAR}. Welche das sind, lässt sich gerade nicht nachsehen.`);
      }
    });
  }

  test("a move is news only to who takes part", async () => {
    for (const [status, team, hears] of [["accepted", "withdrawn", false], ["accepted", "rejected", false], ["invited", "submitted", true], ["accepted", "waitlist", true]] as const) {
      const one = structuredClone(answers.told_clubs!), first = ((one.body as Row).clubs as Row[])[0]!;
      (one.body as Row).clubs = [{ ...first, status, teams: [{ team_id: id("77"), status: team }] }];
      const { summary } = await connector(HOST, [presets, "told_head", one]).preview(edition, { ...moving, tournament_id: TOLD });
      expect([status, team, summary.includes(HEAR)]).toEqual([status, team, hears]);
    }
  });

  test("deleting a tournament that began days ago says when no message goes out any more", async () => {
    const PAST = " Liegt das letzte Spiel schon mehr als einen Tag zurück, geht keine Nachricht mehr hinaus.";
    const begun = (hours: number | null): Answer => ({ ...answers.told_head!, body: { ...(answers.told_head!.body as Row),
      starts_at: hours === null ? null : new Date(Date.now() - hours * 3_600_000).toISOString() } });
    for (const [action, operation, hours, said] of [[edition, "delete", 25, true], [edition, "delete", 23, false], [edition, "delete", null, false],
      [control, "cancel", 25, false]] as const) {
      const { summary } = await connector(HOST, [presets, begun(hours), "told_clubs"]).preview(action, { operation, tournament_id: TOLD });
      expect([operation, hours, summary.endsWith(`${NAMED}${said ? PAST : ""}`)]).toEqual([operation, hours, true]);
    }
  });

  test("deleting a tournament that is cancelled or over tells nobody", async () => {
    for (const status of ["cancelled", "finished"]) {
      const f = connector(HOST, [presets, { ...answers.told_head!, body: { ...(answers.told_head!.body as Row), status } }]);
      const { summary } = await f.preview(edition, { operation: "delete", tournament_id: TOLD });
      expect(summary).toStartWith("Turnier „Sommercup“ löschen. ");
      expect(summary).not.toContain("Verein");
      expect(f.sent.some((entry) => entry.path.endsWith("/clubs"))).toBe(false);
    }
  });

  test("only another start or venue is a move", async () => {
    const f = connector(HOST, [presets, "told_head"]);
    const { summary } = await f.preview(edition, { operation: "update", tournament_id: TOLD, expected_version: 1, changes: { title: "Herbstcup" } });
    expect(summary).not.toContain("Verein");
    expect(f.sent.some((entry) => entry.path.endsWith("/clubs"))).toBe(false);
    for (const changes of [{ venue: null }, { starts_at: "2099-06-13T10:00:00Z" }] as Row[]) {
      const moved = await connector(HOST, [presets, "told_head", "told_clubs"]).preview(edition, { operation: "update", tournament_id: TOLD, expected_version: 1, changes });
      expect(moved.summary).toEndWith(MOVED);
    }
  });

  test("an odd or a long list of names stays one short sentence", async () => {
    const many: Answer = structuredClone(answers.told_clubs!);
    const first = ((many.body as Row).clubs as Row[])[0]!;
    (many.body as Row).clubs = [{ ...first, name: "SV\n„Bach“ \u202e" }, { ...first, name: "kontakt@verein.example" }, ...Array.from({ length: 80 }, (_, at) => ({ ...first, name: `Sportverein Nummer ${at}` }))];
    const { summary } = await connector(HOST, ["told_head", many]).preview(control, { operation: "cancel", tournament_id: TOLD });
    expect(summary).toStartWith("Turnier „Sommercup“ absagen. ");
    expect(summary).toContain(` ${HEAR}: SV Bach, ein Verein ohne lesbaren Namen, Sportverein Nummer 0,`);
    expect(summary).toMatch(/ und \d+ weitere \(alle in overview\)\.$/u);
  });

  test("other steps of a tournament do not ask for clubs", async () => {
    const running = { ...answers.told_nobody_head!, body: { ...(answers.told_nobody_head!.body as Row), status: "running" } };
    const f = connector(HOST, [presets, running]);
    await f.preview(control, { operation: "finish", tournament_id: NOBODY, reveal_run: id("58") });
    await f.preview(control, { operation: "reset", tournament_id: NOBODY, reveal_run: id("58") });
    expect(f.sent.some((entry) => entry.path.endsWith("/clubs"))).toBe(false);
  });
});

describe("refusals", () => {
  const ERASED = { tournament_id: about("overview_erased"), invitation_id: answers.remind_erased!.path.split("/")[3]! };
  // recording, club, action, input, start of the sentence, code
  const cases: [string, string, Action, Row, (string | Answer)[], string][] = [
    ["settings_public_locked", HOST, clubs, { operation: "settings_set", tournament_id: CUP, expected_version: 2, roster_public: true }, [stateFrom("settings_invited", `/v2/tournaments/${CUP}/clubs/settings`), { ...answers.call_preview_off!, path: `/v2/tournaments/${CUP}/clubs/call` }], "Kader dürfen nur öffentlich sein"],
    ["settings_invalid", HOST, clubs, { operation: "settings_set", tournament_id: CUP, expected_version: 2, roster_min: 30, roster_max: 3 }, [stateFrom("settings_invited", `/v2/tournaments/${CUP}/clubs/settings`), { ...answers.call_preview_off!, path: `/v2/tournaments/${CUP}/clubs/call` }], "Eine Einstellung passt nicht. Prüfe roster_max"],
    ["host_contact_incomplete", HOST, clubs, { ...input("host_contact_incomplete", "invite"), tournament_id: id("26") }, [{ ...answers.invitation_unsent!, path: `/v2/tournaments/${id("26")}/clubs` }, { ...answers.tournament!, path: `/v2/tournaments/${id("26")}` }], "Für E-Mails an Vereine ohne Comvenio fehlt beim eigenen Verein noch: der Ort, die E-Mail-Adresse."],
    ["invite_key_reused", HOST, clubs, { operation: "invite", tournament_id: CUP, request_id: id("6"), clubs: [{ club_id: GUEST }] }, ["tournament", "invitation_unsent", batch([club(GUEST, "TSV Wiesenegg")])], "Diese request_id gehört schon zu einem anderen Auftrag."],
    ["correct_address_in_use", HOST, clubs, { operation: "correct", tournament_id: CUP, invitation_id: id("c"), expected_version: 1, changes: { email: "Turnier@Auental.example", address_source: "known_contact" } }, ["overview"], "Diese Adresse gehört in diesem Turnier schon"],
    ["remind_too_early", HOST, clubs, input("remind_too_early", "remind", { tournament_id: CUP, invitation_id: INVITED }), ["invitation_unsent"], "Dieser Verein hat erst vor Kurzem eine Nachricht bekommen. Wieder möglich ab 23.12.2026, 11:00 Uhr."],
    ["waitlist_places_free", HOST, clubs, input("waitlist_places_free", "waitlist", { team_id: LIONS }), ["team"], "Es ist noch ein Platz frei."],
    ["confirm_again", HOST, clubs, input("confirm_again", "confirm", { team_id: LIONS }), [team("confirm")], "Im Stand „bestätigt“ geht das nicht, nur bei: gemeldet."],
    ["tournament_full", HOST, clubs, input("tournament_full", "confirm", { team_id: id("28") }), [{ ...answers.team!, path: `/v2/club-teams/${id("28")}` }], "Das Turnier ist voll."],
    ["respond_forbidden", GUEST, guest, input("respond_forbidden", "respond", { tournament_id: CUP, invitation_id: INVITED }), ["guest_show"], "Diese Person darf das für diesen Verein nicht entscheiden."],
    ["report_per_club", GUEST, guest, input("report_per_club", "report", { tournament_id: CUP }), ["guest_show", "report_dry_run"], "Der Verein hat schon so viele Mannschaften gemeldet"],
    ["report_again", GUEST, guest, input("report_again", "report", { tournament_id: CUP }), ["guest_show", "report_dry_run"], "Diese Mannschaft ist für das Turnier schon gemeldet."],
    ["report_no_right_age", GUEST, guest, input("report_no_right_age", "report", { tournament_id: CUP }), ["guest_show", "report_dry_run"], "Diese Person darf Mannschaften betreuen, aber bei der Mannschaft fehlt die Altersklasse."],
    ["club_not_verified", HOST, clubs, { operation: "settings_set", tournament_id: about("club_not_verified"), expected_version: 1, access: "open" }, [{ ...answers.settings_before_call!, path: `/v2/tournaments/${about("club_not_verified")}/clubs/settings` }, { ...answers.call_preview_off!, path: `/v2/tournaments/${about("club_not_verified")}/clubs/call` }], "Der eigene Verein ist bei Comvenio noch nicht geprüft."],
    // 31 days after the tournament the names are gone, and the link with them.
    ["correct_erased", HOST, clubs, { operation: "correct", ...ERASED, expected_version: 2, changes: { email: "neu@auental.example", address_source: "known_contact" } }, ["overview_erased"],
      "Das geht für dieses Turnier gerade nicht: Der Zugang ist nicht auf Einladungen gestellt (access: invited oder both), der Meldeschluss ist vorbei oder der Link des Vereins ist nach dem Turnier abgelaufen."],
  ];
  for (const [name, own, action, data, reads, sentence] of cases) {
    test(`${name} is said in a sentence`, async () => {
      const f = connector(own, [...reads, name]);
      const { confirmation } = await f.preview(action, data);
      const refused = await f.refusal(action, { ...data, confirmation });
      expect(refused.detail).toStartWith(sentence);
      expect(refused.text).toContain(`Grund: ${sentence}`);
      expect(refused.code).toBe(answers[name]!.status === 403 ? "PERMISSION_DENIED" : answers[name]!.status === 422 ? "VALIDATION_FAILED" : "CONFLICT");
    });
  }

  test("reads refuse with a sentence too", async () => {
    const short = connector(HOST, [{ ...answers.search_short!, query: { ...answers.search_short!.query, q: "a b" } }]);
    expect((await short.refusal(clubs, { operation: "search", tournament_id: CUP, q: "a b" })).detail).toContain("q: 2 bis 100 Zeichen");
    for (const [name, start] of [["member_no_right", "Diese Person darf für diesen Verein keine passende Mannschaft melden."], ["member_no_right_age", "Diese Person darf Mannschaften betreuen, aber bei der Mannschaft fehlt die Altersklasse."]] as const) {
      const refused = await connector(GUEST, [name]).refusal(guest, { operation: "teams", sport: "football" });
      expect(refused).toMatchObject({ code: "PERMISSION_DENIED" });
      expect(refused.detail).toStartWith(start);
    }
    expect((await connector(GUEST, ["member_roster_unknown"]).refusal(guest, { operation: "teams", team_season_id: "00000000-0000-4000-9000-000000000004" })).detail)
      .toStartWith("Diese Mannschaft gibt es in keiner laufenden Saison des eigenen Vereins.");
    expect((await connector(GUEST, ["guest_no_right"].map((name) => ({ ...answers[name]!, query: { club_id: GUEST } }))).refusal(guest, { operation: "show", tournament_id: CUP })).code).toBe("PERMISSION_DENIED");
  });

  test("a limit, a large body and a service that is away are refusals with nothing written", async () => {
    const data = input("invite_mail", "invite", { tournament_id: CUP });
    for (const [status, body, code, sentence] of [
      [429, { detail: "mail_limit", limit: 200 }, "CONFLICT", "Für heute ist die Grenze von 200 E-Mails"],
      [429, { detail: "remind_too_early", can_remind_at: "2099-01-01T11:00:00+00:00" }, "CONFLICT", "Dieser Verein hat erst vor Kurzem eine Nachricht bekommen. Wieder möglich ab 01.01.2099, 12:00 Uhr."],
      [429, { detail: "too_many_requests" }, "RATE_LIMITED", "Zu viele Anfragen in kurzer Zeit."],
      [answers.told_large!.status, answers.told_large!.body as Row, "VALIDATION_FAILED", "Die Angaben sind zu umfangreich. Es wurde nichts geändert. Teile sie auf mehrere Aufträge auf."],
      [answers.request_timeout!.status, answers.request_timeout!.body as Row, "CONFLICT", "Die Angaben sind nicht rechtzeitig beim Turnierdienst angekommen. Es wurde nichts geändert. Bitte den Auftrag noch einmal senden."],
      [503, { detail: "service_unavailable" }, "CONFLICT", "Ein beteiligter Dienst antwortet gerade nicht. Es wurde nichts geändert."],
      [422, { detail: "registration_invalid", t2_reason: "clubs[0].name" }, "VALIDATION_FAILED", "Eine Angabe passt nicht. Prüfe Verein Nr. 1 in clubs, Feld name."],
    ] as const) {
      const f = connector(HOST, ["tournament", "invitation_unsent", { ...answers.invite_mail!, status, body: body as unknown as JsonValue }]);
      const { confirmation } = await f.preview(clubs, data);
      const refused = await f.refusal(clubs, { ...data, confirmation });
      expect(refused.code).toBe(code);
      expect(refused.detail).toStartWith(sentence);
    }
    // Any other 503 stays an unknown outcome of a write.
    const f = connector(HOST, ["tournament", "invitation_unsent", { ...answers.invite_mail!, status: 503, body: { detail: "Service Unavailable" } }]);
    const { confirmation } = await f.preview(clubs, data);
    expect((await f.refusal(clubs, { ...data, confirmation })).code).toBe("OUTCOME_UNKNOWN");
  });

  test("a body that is too large is refused the same way outside the area", async () => {
    const f = connector(HOST, [presets, { ...answers.told_large!, path: "/v2/tournaments" }]);
    const refused = await f.refusal(edition, { operation: "create", title: "Sommercup", preset: "fussball_ko" });
    expect(refused).toMatchObject({ code: "VALIDATION_FAILED", detail: "Die Angaben sind zu umfangreich. Es wurde nichts geändert. Teile sie auf mehrere Aufträge auf." });
  });

  test("switched off is not the same as not found", async () => {
    const off = "Der Bereich „Vereine und Teams“ ist für Turniere noch nicht eingeschaltet.";
    const gone = "Das Turnier, die Einladung oder die Mannschaft wurde nicht gefunden oder gehört nicht zum eigenen Verein.";
    const area = (name: string, own: string): Answer => ({ ...answers[name]!, path: `/v2/clubs/${own}/tournament-invitations` });
    const settings = { operation: "settings_get", tournament_id: about("off_settings") };
    expect(await connector(HOST, ["off_settings", area("off_invitations", HOST)]).refusal(clubs, settings)).toMatchObject({ code: "NOT_FOUND", message: off });
    for (const on of ["guest_invitations", "guest_no_right"]) {
      expect((await connector(HOST, ["off_settings", area(on === "guest_no_right" ? "guest_no_right" : on, HOST)].map((entry) => typeof entry === "string" ? entry : { ...entry, query: {} })).refusal(clubs, settings)).message).toBe(gone);
    }
    // Not certain: the sentence names both.
    const unsure = await connector(HOST, ["off_settings", area("respond_unavailable", HOST)]).refusal(clubs, settings);
    expect(unsure.message).toBe("Das Turnier, die Einladung oder die Mannschaft wurde nicht gefunden, oder der Bereich „Vereine und Teams“ ist noch nicht eingeschaltet.");
    // Also in the preview of a write, and for the public list, which is empty while the area is off.
    expect((await connector(HOST, ["off_settings", area("off_invitations", HOST)]).refusal(clubs, { operation: "settings_set", tournament_id: about("off_settings"), expected_version: 1, confirm: true })).message).toBe(off);
    expect((await connector(GUEST, ["off_calls", "off_invitations"]).refusal(guest, { operation: "calls" })).message).toBe(off);
    const none = await connector(GUEST, ["off_calls", "guest_invitations"]).call(guest, { operation: "calls" });
    expect((none.result as Row).calls).toEqual([]);
  });

  test("every code the service sends in these routes has a sentence", () => {
    // grep of V2Error, conflict and invalid in app/vereine of the tournament-service (both branches of the fixture) and of
    // app/routes/team_tournament.py of the member-service.
    const sent = ["address_in_use", "address_missing", "age_key_in_use", "body_too_large", "call_incomplete", "call_needs_registration", "club_has_account",
      "club_name_in_use", "club_not_verified", "club_revoked", "club_status_invalid", "clubs_not_supported", "competition_not_supported", "forbidden",
      "host_contact_incomplete", "invitations_closed", "mail_limit", "managed_by_club_team", "no_more_invitations", "no_team_report_right",
      "NO_TEAM_REPORT_RIGHT", "notice_missing", "places_free", "registration_closed", "registration_invalid", "remind_too_early", "request_key_reused",
      "roster_missing", "roster_public_by_club", "roster_public_locked", "service_unavailable", "sport_unknown", "start_no_exhausted",
      "team_already_registered", "team_too_old", "teams_confirmed", "teams_per_club_reached", "too_many_requests", "tournament_full",
      "tournament_invalid", "tournament_status_invalid", "version_conflict"];
    expect(sent.filter((code) => !CLUB_REFUSAL_CODES.includes(code))).toEqual([]);
    const refused = Object.entries(recorded as unknown as Record<string, Answer>).filter(([name, answer]) => !name.startsWith("_") && answer.status >= 400 && answer.status !== 404 && !name.startsWith("member_team"));
    for (const [, answer] of refused) {
      const detail = (answer.body as Row).detail as string | { code: string };
      expect(CLUB_REFUSAL_CODES).toContain(typeof detail === "string" ? detail : detail.code);
    }
  });
});

describe("rights, clubs and secrets", () => {
  test("the acting club comes from the sign-in, and the public link has no way in", async () => {
    const f = connector(HOST, ["settings"]);
    await expect(f.call(clubs, { operation: "settings_get", tournament_id: CUP }, GUEST)).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    await expect(connector(GUEST, ["guest_invitations"]).call(guest, { operation: "invitations" }, HOST)).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(f.sent).toHaveLength(0);
    const routes = [clubs, guest].flatMap((action) => Object.values(definitions[action as typeof clubs].operations)).flatMap((operation) => operation.backend_routes.map((entry) => entry.normalized_path_template));
    expect(routes.filter((path) => /public\/club-invitation|token/u.test(path))).toEqual([]);
  });

  test("a member who may only register is no reviewer; a trainer needs no club right", async () => {
    await expect(connector(HOST, ["overview"], { register_tournament_participant: true, view_tournaments: true }).call(clubs, { operation: "overview", tournament_id: CUP })).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await connector(HOST, ["overview"], { manage_tournament_participants: true }).call(clubs, { operation: "overview", tournament_id: CUP });
    await expect(connector(HOST, ["settings"], { manage_tournament_participants: true }).call(clubs, { operation: "settings_get", tournament_id: CUP })).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await connector(GUEST, ["guest_invitations"], {}).call(guest, { operation: "invitations" });
  });

  test("an address, a key or a link the service would send never reaches the caller", async () => {
    const leaky: Answer = structuredClone(answers.overview!);
    Object.assign(((leaky.body as Row).clubs as Row[])[0]!, { email: "geheim@verein.example", contact_name: "Sepp Test", link: "https://x/#token=abc", token: "abc", key: "abc" });
    const { result } = await connector(HOST, [leaky]).call(clubs, { operation: "overview", tournament_id: CUP });
    expect(JSON.stringify(result)).not.toMatch(/geheim|Sepp|token|abc/u);
    const loud: Answer = { ...answers.correct_address_in_use!, body: { detail: "address_in_use", email: "geheim@verein.example", message: "geheim@verein.example", t2_reason: "geheim@verein.example" } };
    const f = connector(HOST, ["overview", loud]);
    const data = { operation: "correct", tournament_id: CUP, invitation_id: id("c"), expected_version: 1, changes: { email: "info@moosbach.example", address_source: "known_contact" } };
    const { summary, confirmation } = await f.preview(clubs, data);
    expect(summary).not.toContain("@");
    expect((await f.refusal(clubs, { ...data, confirmation })).raw).not.toMatch(/geheim|moosbach/u);
  });

  test("the input refuses what the service would refuse, before any request", async () => {
    const wrong: [Action, Row][] = [
      [clubs, { operation: "settings_set", tournament_id: CUP, expected_version: 1 }],
      [clubs, { operation: "invite", tournament_id: CUP, request_id: id("1"), clubs: [{ name: "Ohne Herkunft", email: "a@b.example" }] }],
      [clubs, { operation: "invite", tournament_id: CUP, request_id: id("1"), clubs: [] }],
      [clubs, { operation: "correct", tournament_id: CUP, invitation_id: INVITED, expected_version: 1, changes: { email: "a@b.example" } }],
      [clubs, { operation: "reject", team_id: LIONS, expected_version: 1 }],
      [clubs, { operation: "roster", team_id: LIONS, expected_version: 1, roster: [{ name: "Toni Test" }] }],
      [clubs, { operation: "add_team", tournament_id: CUP, request_id: id("1"), team_name: "Erste" }],
      [clubs, { operation: "add_team", tournament_id: CUP, request_id: id("1"), club: { club_id: GUEST }, team_name: "Erste", dry_run: true }],
      [guest, { operation: "report", tournament_id: CUP, team_season_id: id("d"), request_id: id("e"), roster: [{ roster_id: id("f") }] }],
      [guest, { operation: "report", tournament_id: CUP, team_season_id: id("d"), request_id: id("e"), notice: 1, roster: [{ roster_id: id("f") }, { roster_id: id("f") }] }],
      [guest, { operation: "calls", radius_km: 20 }],
      [guest, { operation: "show" }],
      [guest, { operation: "teams" }],
    ];
    for (const [action, data] of wrong) {
      const f = connector(HOST, []);
      expect(schemas[action].input.safeParse({ club_id: HOST, ...data }).success).toBe(false);
      await expect(f.call(action, data)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
      expect(f.sent).toHaveLength(0);
    }
  });
});

// sport-register v1 § 4 and turnier-ansicht v2 § 11: the leader sets, changes and clears the age class of the tournament.
describe("the age class of a tournament", () => {
  const change = (name: string) => ({ operation: "update", tournament_id: answers[name]!.path.split("/").at(-1)!, changes: answers[name]!.request! });
  const state = (name: string): Answer => ({ ...answers[name]!, method: "GET", request: null });

  test.each([
    ["age_open", "age_adults", "Altersklasse von offen auf Erwachsene. Das Turnier ist damit für Erwachsene. Bestätigt wird, dass nur Erwachsene teilnehmen."],
    ["age_names", "age_youth", "Altersklasse von Erwachsene auf U13. Das Turnier ist damit für Jugend. Öffentlich stehen keine Namen von Personen und keine Kader."],
    ["age_youth", "age_cleared", "Altersklasse entfernen, bisher U13. Das Turnier bleibt eines für Jugend."],
    ["age_cleared", "age_senior", "Altersklasse von offen auf Ü40. Das Turnier ist damit für Erwachsene. Öffentliche Namen"],
    ["age_running", "age_running_changed", "Altersklasse von U13 auf U12."],
    ["age_reported", "age_reported_changed", "Öffentliche Namen von Mannschaften, die nicht mehr passen, bildet der Dienst neu; eine Ausschreibung zeigt die Änderung sofort."],
    ["age_off_before", "age_off", "Altersklasse von offen auf U11."],
  ])("%s → %s: the preview says what follows, the confirmed order is the recorded one", async (before, after, sentence) => {
    const { confirmed } = connector(HOST, [presets, state(before), after]);
    const { summary, write, result } = await confirmed(edition, change(after));
    expect(summary).toContain(sentence);
    expect(write).toMatchObject({ method: "PATCH", path: answers[after]!.path, body: answers[after]!.request! });
    expect(lost(answers[after]!.body, result)).toEqual([]);
  });

  test("a further setting in the same order is named", async () => {
    const { preview } = connector(HOST, [presets, state("age_youth")]);
    const { summary } = await preview(edition, { ...change("age_cleared"), changes: { age_key: null, notes: "Rasenplatz" } });
    expect(summary).toContain("Dazu weitere Einstellungen ändern.");
  });

  test.each([
    ["adults without a confirmation", state("age_open"), { age_key: "ADULT" }, "age_class_unconfirmed", "confirm_adults: true"],
    ["adults after the start of a youth tournament", state("age_running"), { age_key: "O40", confirm_adults: true }, "age_class_locked", "nur vor dem Start"],
    ["a service that does not know the age class", { ...state("age_open"), body: { ...(state("age_open").body as Row), age_key: undefined } as unknown as Row },
      { age_key: "U11" }, "age_key_unsupported", "kennt die Altersklasse in dieser Umgebung noch nicht"],
  ] as [string, Answer, Row, string, string][])("refused before anything is written: %s", async (_name, before, changes, code, sentence) => {
    const { refusal, writes } = connector(HOST, [presets, before]);
    const refused = await refusal(edition, { operation: "update", tournament_id: before.path.split("/").at(-1)!, changes });
    expect(refused.detail).toContain(sentence);
    expect(refused.raw).not.toContain(code);
    expect(writes()).toEqual([]);
  });

  test.each([
    ["age_reported", "age_in_use", "passt mindestens eine gemeldete Mannschaft nicht"],
    ["age_names", "age_locked", "nur vor dem Start"],
    ["age_cleared", "age_unconfirmed", "confirm_adults: true"],
    ["age_open", "age_invalid", "ADULT, U5 bis U23 oder O30 bis O80"],
    ["age_youth", "request_timeout", "Es wurde nichts geändert. Bitte den Auftrag noch einmal senden."],
  ])("the service refuses the confirmed order (%s, %s): a German sentence", async (before, name, sentence) => {
    const path = answers[before]!.path;
    const { preview, refusal } = connector(HOST, [presets, state(before), { ...answers[name]!, method: "PATCH", path }]);
    const order = { operation: "update", tournament_id: path.split("/").at(-1)!, changes: { age_key: name === "age_in_use" ? "U9" : "O40", ...(before === "age_open" ? { confirm_adults: true } : {}) } };
    const { confirmation } = await preview(edition, order);
    const refused = await refusal(edition, { ...order, confirmation });
    expect(refused.detail).toContain(sentence);
    expect(refused.raw).not.toContain((answers[name]!.body as { detail: string }).detail);
  });

  test("a confirmation ends when the age class changed in between", async () => {
    const before = { ...state("age_youth") };
    const { preview, call, writes } = connector(HOST, [presets, before, "age_cleared"]);
    const { confirmation } = await preview(edition, change("age_cleared"));
    before.body = { ...(before.body as Row), age_key: "U15" };
    const again = await call(edition, { ...change("age_cleared"), confirmation }).catch((error: unknown) => error);
    expect((again as { status?: string }).status).not.toBe("completed");
    expect(writes()).toEqual([]);
  });

  test("the schema offers it only where the service takes it", () => {
    const schema = schemas[edition].input;
    const order = change("age_youth");
    expect(schema.safeParse({ club_id: HOST, ...order }).success).toBe(true);
    // age_create and age_versioned: the service refuses both.
    expect([answers.age_create!.status, answers.age_versioned!.status]).toEqual([422, 422]);
    expect(schema.safeParse({ club_id: HOST, operation: "create", title: "Herbstcup", preset: "fussball_ko" }).success).toBe(true);
    expect(schema.safeParse({ club_id: HOST, operation: "create", title: "Herbstcup", preset: "fussball_ko", age_key: "U11" }).success).toBe(false);
    expect(schema.safeParse({ club_id: HOST, ...order, expected_version: 1 }).error!.issues[0]!.message)
      .toBe("Die Altersklasse in einem eigenen Auftrag ohne expected_version senden.");
    for (const changes of [{ age_key: "U4" }, { age_key: "u13" }, { confirm_adults: true }, { age_key: null, confirm_adults: true }, { age_key: "ADULT", confirm_adults: false }]) {
      expect(schema.safeParse({ club_id: HOST, ...order, changes }).success).toBe(false);
    }
  });
});

test("the list for the leader marks equal names, and only while the area is switched on", async () => {
  for (const [name, marks] of [["registrations_same_name", [true, true]], ["registrations_off", [undefined, undefined]]] as const) {
    const { call } = connector(HOST, [name]);
    const { result } = await call(registration, { operation: "list", tournament_id: answers[name]!.path.split("/")[3]! });
    expect((result as { entries: Row[] }).entries.map((entry) => entry.same_name)).toEqual([...marks]);
    // The accounts behind the names stay with the service.
    expect(new Set(lost((answers[name]!.body as Row).entries!, (result as Row).entries))).toEqual(new Set(["..members..user_id"]));
  }
});
