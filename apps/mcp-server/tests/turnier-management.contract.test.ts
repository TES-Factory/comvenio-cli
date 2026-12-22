import { expect, test } from "bun:test";
import type { RequestContext } from "@comvenio/connector-contracts";
import { K9_ACTION_SCHEMAS as schemas } from "../src/tools/meeting-tournament/schemas.ts";
import { K9_ACTION_DEFINITIONS as definitions } from "../src/tools/meeting-tournament/definitions.ts";
import { createK9ToolSets } from "../src/tools/meeting-tournament/tool-sets.ts";
import { registration, entries, series, edition, competitions, type Row } from "../src/tools/meeting-tournament/management.ts";
import type { K9ActionId } from "../src/tools/meeting-tournament/types.ts";

const club_id = crypto.randomUUID(), tournament_id = crypto.randomUUID(), series_id = crypto.randomUUID();
const subject_id = crypto.randomUUID(), entry_id = crypto.randomUUID(), guest_ref = crypto.randomUUID();
const request_id = crypto.randomUUID(), a = crypto.randomUUID(), b = crypto.randomUUID(), main = crypto.randomUUID();
const context: RequestContext = { club_id, subject_id, request_id, surface: "cli", provider: null,
  oauth_grant_id: subject_id, department_id: null, scopes: ["event.read", "event.write"],
  capability_version: "C".repeat(43), locale: "de-DE", timezone: "Europe/Berlin" };
const input = { tournament_id, expected_version: 7 };
const person = { display_name: "Privat", informed: true, notice: 2 };
const solo = { id: a, display_name: "Privat", person_kind: "guest", status: "open", competition_id: null, entry_id: null };
const pair = { id: entry_id, start_no: 4, name: "Privat", kind: "pair", status: "waiting_partner", can_complete: true, can_split: false };
const lifecycle = { editions: 0, active_editions: 0, tracks: 0, history: 0, can_delete: true, can_archive: false, can_restore: false };
const listing = { version: 7, tournament_id, status: "open", pair_competition_ids: [main], solos: [solo, { ...solo, id: b, person_kind: "account" }], entries: [pair] };
const path = "/v2/management/tournaments/" + tournament_id;
const query = { club_id, view: "management" };
const token = "secret".repeat(5);
function fixture(state: Row = listing, answer: Row = { version: 8, changed: true }, enabled = true) {
  const calls: Row[] = [];
  const tool = createK9ToolSets({
    client: { async request(req: Row) {
      calls.push(req);
      if (req.path === "/v2/presets") return { capabilities: { tournament_management: { supported: true, enabled } } };
      return req.method === "GET" || String(req.path).endsWith("/options") ? state : answer;
    } } as never,
    write_safety: { async execute(_request, mutation) { return mutation(); } },
  }).tournament;
  const call = (action_id: K9ActionId, data: Row, manage = true, overrides = {}) => tool.execute({
    action_id, input: { club_id, ...data }, context: { ...context, ...overrides },
    capability_snapshot: { club_id, subject_id, member_id: a, department_ids: [], sources: [],
      permissions: { manage_tournaments: manage, view_tournaments: true, manage_tournament_results: true },
      capability_version: context.capability_version!, generated_at: new Date().toISOString(), observed_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 60000).toISOString() },
  });
  const writes = () => calls.filter(c => c.method !== "GET" && !String(c.path).endsWith("/options"));
  const preview = async (id: K9ActionId, data: Row) => {
    const result = await call(id, data);
    expect(result.status).toBe("confirmation_required");
    expect(writes()).toHaveLength(0);
    const { preview } = result.result as { preview: Row };
    expect(preview.summary).not.toContain("Privat");
    expect(preview.summary).not.toContain(token);
    expect(preview.summary).not.toContain(guest_ref);
    return { confirmation: { preview_id: preview.preview_id!, confirmation_token: preview.confirmation_token! }, summary: preview.summary };
  };
  return { call, preview, calls, writes, async confirm(id: K9ActionId, data: Row) {
    const { confirmation } = await preview(id, data);
    const result = await call(id, { ...data, confirmation });
    expect(writes()).toHaveLength(1);
    return result.result;
  } };
}

test("management input rejects ambiguous identities and mixed operations before any request", async () => {
  const f = fixture();
  for (const partner of [{}, { ...person, user_id: b }, { ...person, solo_id: b }, { display_name: " " }, { ...person, notice: 1 }]) {
    expect(schemas[registration].input.safeParse({ club_id, ...input, operation: "complete_pair", entry_id, partner }).success).toBe(false);
  }
  for (const extra of [{ seed: 1, pairs: [[a, b]] }, { pairs: [[a, a]] }, { pairs: [[a, b], [b, main]] }, { seed: -1 }, { pairs: [] }]) {
    await expect(f.call(registration, { ...input, operation: "pair", ...extra } as Row)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  }
  for (const members of [undefined, [{ name: "A" }], [{ name: "A" }, { name: "B", user_id: b }], Array(3).fill({ name: "A" }), Array(12).fill({ name: "A" })]) {
    expect(schemas[entries].input.safeParse({ club_id, ...input, operation: "add", request_id, entries: [{ kind: "pair", name: "P", members }] }).success).toBe(false);
  }
  for (const change of [{}, { blocked: true, erase: true }, { objected: false, confirm: true }]) {
    expect(schemas[registration].input.safeParse({ club_id, ...input, operation: "guest_change", guest_ref, ...change }).success).toBe(false);
  }
  expect(f.calls).toHaveLength(0);
});

test("registration changes use the versioned route and preserve the selected rows", async () => {
  for (const [operation, suffix, extra, body] of [
    ["add_solo", "/solos", { request_id, ...person }, { request_id, ...person }],
    ["complete_pair", "/entries/" + entry_id + "/complete", { entry_id, partner: person }, { partner: person }],
    ["complete_pair", "/entries/" + entry_id + "/complete", { entry_id, partner: { solo_id: b } }, { partner: { solo_id: b } }],
    ["pair", "/solos/pair", { pairs: [[b, a]] }, { pairs: [[b, a]] }],
    ["pair", "/solos/pair", { seed: 0 }, { seed: 0 }],
    ["configure", "/registration", { max_entries: null }, { max_entries: null }],
  ] as [string, string, Row, Row][]) {
    expect(definitions[registration].operations[operation]).toMatchObject({ risk_class: "critical_write", required_scopes: ["event.write"], execution_gate: "agenda_confirmation" });
    const f = fixture();
    await f.confirm(registration, { ...input, operation, ...extra });
    expect(f.writes()[0]).toMatchObject({ query, method: operation === "configure" ? "PUT" : "POST", path: path + suffix });
    expect(f.writes()[0]?.body).toEqual({ expected_version: 7, ...body });
  }
  const split = fixture({ ...listing, entries: [{ ...pair, status: "confirmed", can_split: true }] });
  await split.confirm(registration, { ...input, operation: "split_pair", entry_id });
  expect(split.writes()[0]).toMatchObject({ path: path + "/entries/" + entry_id + "/split", body: { expected_version: 7, confirm: true } });
  const remove = fixture();
  await remove.confirm(registration, { ...input, operation: "remove_solo", solo_id: b });
  expect(remove.writes()[0]).toMatchObject({ method: "DELETE", query: { ...query, expected_version: "7" }, path: path + "/solos/" + b });
  expect(remove.writes()[0]).not.toHaveProperty("body");
});

test("no write after swapped rows, changed grant, lost rights, missing capability or stale state", async () => {
  const f = fixture();
  const data = { ...input, operation: "remove_solo", solo_id: a };
  const { confirmation } = await f.preview(registration, data);
  await expect(f.call(registration, { ...data, solo_id: b, confirmation })).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
  await expect(f.call(registration, { ...data, confirmation }, true, { oauth_grant_id: a })).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
  await expect(f.call(registration, { ...data, confirmation }, false)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  await expect(f.call(registration, { operation: "list", tournament_id }, false)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  await expect(f.call(registration, { ...data, club_id: a })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
  await expect(f.call(registration, { ...data, expected_version: 6 })).rejects.toMatchObject({ detail: "version_conflict" });
  await expect(f.call(registration, { operation: "pair", tournament_id })).rejects.toMatchObject({ detail: "management_version_required" });
  await expect(fixture(listing, {}, false).call(registration, data)).rejects.toMatchObject({ detail: "management_disabled" });
  expect(f.writes()).toHaveLength(0);
});

test("guest decisions are separate from regular registration data and previews", async () => {
  const items = [{ guest_ref, solo_id: a, entry_id: null, blocked: true, objected: true, display_name: "Privat" }];
  for (const change of [{ erase: true }, { withdraw: true }, { objected: false }, { blocked: false }, { display_name: "Neu" }] as Row[]) {
    const f = fixture({ version: 7, items });
    await f.confirm(registration, { ...input, operation: "guest_change", guest_ref, ...change });
    expect(f.writes()[0]?.body).toEqual({ expected_version: 7, guest_ref, ...change, ...(change.erase || change.withdraw ? { confirm: true } : {}) });
  }
  const f = fixture({ version: 7, items });
  expect((await f.call(registration, { operation: "guest_cases", tournament_id })).result).toEqual({ version: 7, items });
  expect(f.calls.at(-1)).toMatchObject({ query, path: "/v2/tournaments/" + tournament_id + "/guest-cases" });
});

test("04 uses a receipt for complete pairs and a guarded status patch for withdrawal", async () => {
  const data = { request_id, entries: [{ name: "Privat", members: [] }, { name: "Team", members: [{ name: "A" }, { name: "B" }] }], informed: true, notice: 2 };
  const receipt = { ids: [a, b], replayed: true, applied_version: 8 };
  const f = fixture({ ...listing, id: tournament_id }, receipt);
  expect(await f.confirm(entries, { ...input, operation: "add", ...data })).toEqual(receipt);
  expect(f.writes()[0]?.body).toEqual({ ...data, expected_version: 7 });
  const read = fixture(receipt);
  expect((await read.call(registration, { tournament_id, request_id, operation: "receipt" })).result).toEqual(receipt);
  expect(read.calls.at(-1)?.path).toEndWith("/registration-receipts/" + request_id);
  const withdrawal = fixture();
  await withdrawal.confirm(entries, { ...input, operation: "withdraw", entry_id, expected_status: "waiting_partner" });
  expect(withdrawal.writes()[0]?.body).toEqual({ expected_status: "waiting_partner", status: "withdrawn", expected_version: 7 });
});

test("mixed edit stays atomic, dates are displayed in Berlin, null and zero survive", async () => {
  const head = { id: tournament_id, version: 7, title: "Privat", registration: { closes_at: null }, settings: { entry_fee: 12 }, competitions: [{ key: "main", id: main }] };
  const changes = { starts_at: "2027-10-31T02:30:00+01:00", registration: { closes_at: null }, venue: null, settings: { entry_fee: 0 } };
  const data = { ...input, operation: "update", changes };
  const f = fixture(head);
  const { summary, confirmation } = await f.preview(edition, data);
  expect(summary).toContain("31.10.2027");
  expect(summary).toContain("+01:00");
  await f.call(edition, { ...data, confirmation });
  expect(f.writes()).toHaveLength(1);
  expect(f.writes()[0]?.body).toEqual({ expected_version: 7, ...changes });
  await expect(fixture({ ...head, registration: { closes_at: "2027-11-02T00:00:00Z" } }).call(edition,
    { ...data, changes: { starts_at: changes.starts_at } })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  const c = fixture(head);
  await c.confirm(competitions, { ...input, operation: "update", competition_id: main, changes: { settings: { entry_fee: null } } });
  expect(c.writes()[0]).toMatchObject({ path: "/v2/management/competitions/" + main, body: { settings: { entry_fee: null }, expected_version: 7 } });
});

test("series actions distinguish deletion, archive and restore", async () => {
  for (const operation of ["archive", "restore", "delete"]) {
    const f = fixture({ id: series_id, version: 7, lifecycle: operation === "delete" ? lifecycle :
      { ...lifecycle, editions: 3, can_delete: false, can_archive: operation === "archive", can_restore: operation === "restore" } });
    await f.confirm(series, { series_id, operation, expected_version: 7 });
    const base = "/v2/management/series/" + series_id;
    if (operation === "delete") {
      expect(f.writes()[0]).toMatchObject({ method: "DELETE", path: base, query: { ...query, expected_version: "7", confirm: "true" } });
      expect(f.writes()[0]).not.toHaveProperty("body");
    } else expect(f.writes()[0]).toMatchObject({ method: "POST", path: base + "/" + operation, query, body: { expected_version: 7, confirm: true } });
  }
});

test("old responses cannot expose the guest case or roster to a reader", async () => {
  const cases = [{ guest_ref, blocked: true, objected: true, display_name: "Privat" }];
  const raw = { ...listing, items: cases, entries: [{ ...pair, members: [{ name: "Privat", person_ref: guest_ref }] }] };
  const f = fixture(raw);
  const management = (await f.call(registration, { operation: "list", tournament_id })).result;
  expect(management).toMatchObject({ version: 7, solos: [solo, { ...solo, id: b, person_kind: "account" }] });
  expect(management).not.toHaveProperty("items");
  const read = (await f.call(edition, { operation: "show", tournament_id }, false)).result;
  expect(JSON.stringify(read)).not.toContain("Privat");
  expect(JSON.stringify(read)).not.toContain(guest_ref);
  const old = fixture({ honor_roll: [{ results_state: "partial", podium: [{ name: "Privat" }] },
    { results_state: "open", podium: [{ name: "Privat" }] }] });
  expect(JSON.stringify((await old.call(series, { operation: "show", series_id })).result)).not.toContain("Privat");
});

test("registration settings send only the difference and never silently re-open by alias", async () => {
  const f = fixture({ ...listing, settings: { entry_mode: "invitation", open: true, max_entries: 30, partner_mode: "organizer" } });
  await f.confirm(registration, { ...input, operation: "configure", open: true, max_entries: 30, partner_mode: "organizer" });
  expect(f.writes()[0]?.body).toEqual({ expected_version: 7, open: true });
});

test("a registration reads and confirms the selected competition, preserving protection and proof", async () => {
  const data = { as: "solo", display_name: "Privat", notice: 2, hide_name: false, competition_id: main };
  const f = fixture({ competitions: [{ competition_id: main, as: ["team", "solo"] }] }, { kind: "solo", solo });
  await f.confirm(registration, { tournament_id, ...data, operation: "register" });
  expect(f.writes()[0]?.path).toBe("/v2/tournaments/" + tournament_id + "/register");
  expect(f.writes()[0]?.body).toEqual(data);
  expect(f.writes()[0]?.query).toEqual({ club_id, view: "player" });
});

test("personal options never expose management fields and partner links stay in the body", async () => {
  const choices = [{ competition_id: main, title: "Doppel", entry_kind: "pair", as: ["team", "solo"] }];
  const f = fixture({ competitions: choices, items: [], invite_token: token });
  expect((await f.call(registration, { operation: "options", tournament_id, invitation_token: token }, false)).result).toEqual({ competitions: choices });
  expect(f.calls.at(-1)).toMatchObject({ method: "POST", path: "/v2/tournaments/" + tournament_id + "/register/options",
    query: { club_id, view: "player" }, body: { invitation_token: token } });
  const accept = fixture({ competitions: [{ ...choices[0]!, as: [] }] }, { entry: { name: "Privat", members: [{ name: "Privat", user_id: b }, { name: "Ich", user_id: subject_id }] } });
  const data = { tournament_id, token, notice: 2, hide_name: true, display_name: "Ich" };
  const out = await accept.confirm(registration, { operation: "accept", ...data });
  expect(JSON.stringify(out)).not.toContain("Privat");
  expect(accept.writes()[0]?.body).toEqual(data);
  expect(accept.writes()[0]?.query).toEqual({ club_id, view: "player" });
});
