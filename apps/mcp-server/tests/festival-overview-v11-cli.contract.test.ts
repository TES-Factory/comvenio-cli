// Contract festival-overview v1.1, CLI part (§ 8, § 10 row comvenio-cli; Finding B-2026-12-13-1-32):
// - festival_overview with the parameter `tag` and the v1.1 fields in the answer (tag, festweit, tage, orte,
//   schichten_bezug), null stays null (FO11-A11);
// - einsatz_kontakte (§ 4.1) read unchanged, also telefon_bis, null stays null;
// - im_einsatz_nennen at the role types and templates (§ 4.7), read back after saving (K28);
// - dienstnummer at a contact only with the confirmation step and dienstnummer_bestaetigt (§ 4.8), read back.
// Test identifiers only (the repository is public), no real ones.
import { describe, expect, test } from "bun:test";

import { createConnectorError, isConnectorError } from "@comvenio/connector-contracts";

import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const OVERVIEW = "cai.event.41.festival_overview" as const;
const TYPES = "cai.event.42.festival_role_types" as const;
const CONTACTS = "cai.event.14.contact_list_add_update_delete" as const;

const club = "a1a1a1a1-1111-4111-8111-111111111111";
const fest = "b1b1b1b1-1111-4111-8111-111111111111";
const dayFr = "b2b2b2b2-2222-4222-8222-222222222222";
const daySa = "b3b3b3b3-3333-4333-8333-333333333333";
const area = "c2c2c2c2-2222-4222-8222-222222222222";
const task = "c3c3c3c3-3333-4333-8333-333333333333";
const contact = "d1d1d1d1-1111-4111-8111-111111111111";
const typeId = "d2d2d2d2-2222-4222-8222-222222222222";
const subject = "e1e1e1e1-1111-4111-8111-111111111111";
const ctx = { club_id: club, subject_id: subject, request_id: "synthetic" } as Args[3];

function parse(action: keyof typeof K8_ACTION_SCHEMAS, raw: Record<string, unknown>) {
  return K8_ACTION_SCHEMAS[action].input.safeParse({ club_id: club, ...raw });
}
async function run(action: keyof typeof K8_ACTION_SCHEMAS, raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as Args[2];
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      if (r.method === "GET" && r.path === `/events/${fest}`) return { id: fest, club_id: club, title: "Fest" };
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as Args[4];
  const operation = (input as { operation: string }).operation;
  const done: { value?: any; error?: any } = await executeK8Operation(action, operation, input, ctx, client).then((value) => ({ value }), (error) => ({ error }));
  return { ...done, requests };
}

const ORTE = [{
  area_id: area, punkte: ["schicht_luecke"],
  schichten: { soll: 24, bestaetigt: 18, fehlt: 6, eingeladen: 2, angefragt: null },
  karte: "unveroeffentlicht", leitung: { name: "Test Leitung", weitere: 0 },
}];
const OVERVIEW_V11 = {
  event_id: fest, stand: "2027-01-10T09:40:00+01:00", fenster_bis: "2027-01-17", unvollstaendig: ["member-service"], zustaende_bekannt: true,
  kennzahlen: {
    gastvereine: { eingeladen: 1, zugesagt: 1, abgesagt: 0, antwort_fehlt: 0, mit_problem: 0 },
    schichten: { plaetze_soll: 24, plaetze_bestaetigt: 18, plaetze_offen: 6, eingeladen: 2, angefragt: null },
    karten: { bereiche_mit_karte: 0, bereiche_brauchen_karte: 1 },
  },
  punkte: [{ regel: "schicht_luecke", anzahl: 6, faellig_am: null, bezug: { area_ids: [area] }, raum: "leute" }],
  fristen: [], anmeldeschluss: null,
  tag: daySa, festweit: ["gastvereine", "checkliste", "fristen", "anmeldeschluss"],
  tage: [{ day_event_id: dayFr, start_time: "2027-06-18T10:00:00+02:00", end_time: "2027-06-18T23:00:00+02:00" }, { day_event_id: daySa, start_time: "2027-06-19T10:00:00+02:00", end_time: null }],
  schichten_bezug: "nicht_begonnen",
  orte: [...ORTE, { area_id: task, punkte: [], schichten: null, karte: null, leitung: { name: null, weitere: 2 } }],
};
const EINSATZ = {
  event_id: fest, stand: "2027-06-19T21:40:00+02:00", tag: daySa, rolle: "einsatz", telefon_bis: "2027-06-19T23:00:00+02:00", unvollstaendig: [],
  ansprechpartner: [
    { eintrag_id: "p1", name: "Test Festleitung", funktionen: ["Festleitung", "Festbüro"], quelle: ["festrolle", "festbuero"], telefon: "+49 0 TEST", notfall: false },
    { eintrag_id: "p2", name: "Test Leitung", funktionen: ["Leitung Bar"], quelle: ["bereichsleitung"], telefon: null, notfall: false },
    { eintrag_id: "k1", name: "Sanitätsdienst", funktionen: ["am Eingang"], quelle: ["kontakt", "neue_quelle_spaeter"], telefon: "+49 0 DIENST", notfall: true },
  ],
  meine_schichten: [{ task_id: task, area_id: area, beginn: "2027-06-19T20:00:00+02:00", ende: "2027-06-19T23:00:00+02:00", ansprechpartner: "p2", nachfolge: { beginn: "2027-06-19T23:00:00+02:00", namen: ["Bartl", "Evi"], weitere: 0 } }],
};

describe("§ 8: festival_overview with the day (tag)", () => {
  test("the operation is named, tag is optional and a UUID, nothing else passes", () => {
    expect(parse(OVERVIEW, { operation: "festival_overview", event_id: fest }).success).toBe(true);
    expect(parse(OVERVIEW, { operation: "festival_overview", event_id: fest, tag: daySa }).success).toBe(true);
    expect(parse(OVERVIEW, { operation: "festival_overview", event_id: fest, tag: "heute" }).success).toBe(false);
    expect(parse(OVERVIEW, { operation: "festival_overview", event_id: fest, tag: daySa, jetzt: "x" }).success).toBe(false);
  });
  test("tag goes on as the query parameter, no tag means no query (the whole festival)", async () => {
    const withTag = await run(OVERVIEW, { operation: "festival_overview", event_id: fest, tag: daySa }, { [`GET /events/${fest}/festival-overview`]: OVERVIEW_V11 });
    const call = withTag.requests.find((r) => r.path.endsWith("/festival-overview"));
    expect(call.query).toEqual({ tag: daySa });
    const without = await run(OVERVIEW, { operation: "festival_overview", event_id: fest }, { [`GET /events/${fest}/festival-overview`]: OVERVIEW_V11 });
    expect(without.requests.find((r) => r.path.endsWith("/festival-overview")).query ?? {}).toEqual({});
  });
  test("FO11-A11: tag, festweit, tage, orte and schichten_bezug reach the caller unchanged, null stays null", async () => {
    const { value } = await run(OVERVIEW, { operation: "festival_overview", event_id: fest, tag: daySa }, { [`GET /events/${fest}/festival-overview`]: OVERVIEW_V11 });
    const shown = K8_ACTION_SCHEMAS[OVERVIEW].output.parse(value) as any;
    expect(shown).toEqual(OVERVIEW_V11);
    expect(shown.orte[1].schichten).toBeNull();
    expect(shown.orte[1].karte).toBeNull();
    expect(shown.orte[1].leitung.name).toBeNull();
    expect(shown.orte[0].schichten.angefragt).toBeNull();
    expect(shown.unvollstaendig).toEqual(["member-service"]);
  });
  test("an answer of a v1 service without the new fields still passes (§ 9)", () => {
    const { tag, festweit, tage, schichten_bezug, orte, ...v1 } = OVERVIEW_V11;
    expect(K8_ACTION_SCHEMAS[OVERVIEW].output.parse(v1)).toEqual(v1);
  });
  test("an unknown karte or punkte code passes as sent", () => {
    const answer = { ...OVERVIEW_V11, orte: [{ ...ORTE[0], karte: "neuer_zustand", punkte: ["neue_regel"] }] };
    expect(K8_ACTION_SCHEMAS[OVERVIEW].output.parse(answer)).toEqual(answer);
  });
  test("422 tag_ungueltig and tag_nicht_im_fest carry the CLI's own reasons", async () => {
    for (const [detail, reason] of [["tag_ungueltig", "festival_overview_tag_invalid"], ["tag_nicht_im_fest", "festival_overview_tag_not_in_festival"]] as const) {
      const refused = createConnectorError({ code: "VALIDATION_FAILED", message: "refused", request_id: "synthetic", retryable: false, detail });
      const { error } = await run(OVERVIEW, { operation: "festival_overview", event_id: fest, tag: daySa }, { [`GET /events/${fest}/festival-overview`]: refused });
      expect(isConnectorError(error)).toBe(true);
      expect(error.detail).toBe(reason);
    }
  });
});

describe("§ 8: einsatz_kontakte", () => {
  test("route, read only, for a member of the club (no planner right), DEV only", () => {
    const op = K8_ACTION_DEFINITIONS[OVERVIEW].operations.einsatz_kontakte!;
    expect(op.risk_class).toBe("read");
    expect(op.required_scopes).toEqual(["event.read"]);
    expect(op.permission_policy.all_of).toEqual(["view_events"]);
    expect(op.backend_routes.map((r) => `${r.method} ${r.normalized_path_template} ${r.purpose}`)).toEqual([
      "GET /events/{event_id} preflight", "GET /events/{event_id}/einsatz-kontakte read",
    ]);
  });
  test("input: the festival and an optional day", () => {
    expect(parse(OVERVIEW, { operation: "einsatz_kontakte", event_id: fest }).success).toBe(true);
    expect(parse(OVERVIEW, { operation: "einsatz_kontakte", event_id: fest, tag: dayFr }).success).toBe(true);
    expect(parse(OVERVIEW, { operation: "einsatz_kontakte", event_id: fest, tag: "x" }).success).toBe(false);
    expect(parse(OVERVIEW, { operation: "einsatz_kontakte" }).success).toBe(false);
  });
  test("one GET, tag as the query, the answer of § 4.1 unchanged including telefon_bis and null numbers", async () => {
    const { value, requests } = await run(OVERVIEW, { operation: "einsatz_kontakte", event_id: fest, tag: daySa }, { [`GET /events/${fest}/einsatz-kontakte`]: EINSATZ });
    const reads = requests.filter((r) => r.path.endsWith("/einsatz-kontakte"));
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatchObject({ method: "GET", service: "event", query: { tag: daySa } });
    const shown = K8_ACTION_SCHEMAS[OVERVIEW].output.parse(value) as any;
    expect(shown).toEqual(EINSATZ);
    expect(shown.telefon_bis).toBe("2027-06-19T23:00:00+02:00");
    expect(shown.ansprechpartner[1].telefon).toBeNull();
    expect(shown.ansprechpartner[2].quelle).toContain("neue_quelle_spaeter");
  });
  test("a member without an own shift: no number, meine_schichten empty, telefon_bis null, unvollstaendig kept", async () => {
    const mitglied = { ...EINSATZ, rolle: "mitglied", telefon_bis: null, unvollstaendig: ["task-service", "umstellung"], meine_schichten: [], ansprechpartner: EINSATZ.ansprechpartner.map((p) => ({ ...p, telefon: null })) };
    const { value } = await run(OVERVIEW, { operation: "einsatz_kontakte", event_id: fest }, { [`GET /events/${fest}/einsatz-kontakte`]: mitglied });
    expect(K8_ACTION_SCHEMAS[OVERVIEW].output.parse(value)).toEqual(mitglied);
  });
  test("an incomplete answer is no state: it is refused, never shown as empty", () => {
    const { telefon_bis, ...without } = EINSATZ;
    // a festival overview answer and an einsatz answer are the only two forms
    expect(K8_ACTION_SCHEMAS[OVERVIEW].output.safeParse(without).success).toBe(false);
    expect(K8_ACTION_SCHEMAS[OVERVIEW].output.safeParse({}).success).toBe(false);
  });
  test("409 keine_festwurzel and a festival of another club stop with their reasons", async () => {
    const refused = createConnectorError({ code: "CONFLICT", message: "refused", request_id: "synthetic", retryable: false, detail: "keine_festwurzel" });
    const { error } = await run(OVERVIEW, { operation: "einsatz_kontakte", event_id: fest }, { [`GET /events/${fest}/einsatz-kontakte`]: refused });
    expect(error.detail).toBe("festival_overview_not_root");
  });
});

describe("§ 8, § 4.7: im_einsatz_nennen at the role types and templates", () => {
  const stored = (flag: boolean | undefined) => [{ id: typeId, event_id: fest, label: "Kassier", sort_order: 0, ...(flag === undefined ? {} : { im_einsatz_nennen: flag }) }];
  test("the field is a boolean, optional (left out = unchanged), and read back with get", async () => {
    const set = (extra: Record<string, unknown>) => parse(TYPES, { operation: "set", event_id: fest, version: "f1", types: [{ label: "Kassier", sort_order: 0, ...extra }] }).success;
    expect(set({ im_einsatz_nennen: true })).toBe(true);
    expect(set({ im_einsatz_nennen: false })).toBe(true);
    expect(set({})).toBe(true);
    expect(set({ im_einsatz_nennen: "ja" })).toBe(false);
    expect(parse(TYPES, { operation: "templates_set", version: "t1", templates: [{ label: "Kassier", sort_order: 0, im_einsatz_nennen: true }] }).success).toBe(true);
    const { value } = await run(TYPES, { operation: "get", event_id: fest }, { [`GET /events/${fest}/festival-role-types`]: stored(true) });
    expect(value.types[0].im_einsatz_nennen).toBe(true);
  });
  test("set sends the field in the body as given", async () => {
    const { requests } = await run(TYPES, { operation: "set", event_id: fest, version: "f1", types: [{ id: typeId, label: "Kassier", sort_order: 0, im_einsatz_nennen: true }] }, {
      [`GET /events/${fest}/festival-role-types`]: stored(false), [`PUT /events/${fest}/festival-role-types`]: stored(true),
    });
    const put = requests.find((r) => r.method === "PUT");
    expect(put.body.types[0].im_einsatz_nennen).toBe(true);
  });
  test("K28: the answer must show the value as sent; an older service that ignores the field counts as not saved", () => {
    const check = K8_ACTION_SCHEMAS[TYPES].results!.set!;
    const sent = { event_id: fest, types: [{ id: typeId, label: "Kassier", im_einsatz_nennen: true }] };
    expect(check({ types: stored(true), version: "f2" }, sent as any)).toBe(true);
    expect(check({ types: stored(false), version: "f2" }, sent as any)).toBe(false);
    expect(check({ types: stored(undefined), version: "f2" }, sent as any)).toBe(false);
    expect(check({ types: [], version: "f2" }, sent as any)).toBe(false);
    // a new type without id is found by its label; a write without the field needs no proof
    expect(check({ types: stored(true), version: "f2" }, { types: [{ label: "Kassier", im_einsatz_nennen: true }] } as any)).toBe(true);
    expect(check({ types: stored(undefined), version: "f2" }, { types: [{ id: typeId, label: "Kassier" }] } as any)).toBe(true);
    const templates = K8_ACTION_SCHEMAS[TYPES].results!.templates_set!;
    expect(templates({ templates: stored(true), version: "t2" }, { templates: [{ id: typeId, label: "Kassier", im_einsatz_nennen: true }] } as any)).toBe(true);
    expect(templates({ templates: stored(undefined), version: "t2" }, { templates: [{ id: typeId, label: "Kassier", im_einsatz_nennen: true }] } as any)).toBe(false);
  });
});

describe("§ 8, § 4.8: dienstnummer at a contact", () => {
  const op = (extra: Record<string, unknown>) => parse(CONTACTS, { operation: "dienstnummer", contact_id: contact, ...extra });
  test("setting needs dienstnummer_bestaetigt: true, with a reason; taking it back does not", () => {
    expect(op({ dienstnummer: true }).success).toBe(false);
    expect(op({ dienstnummer: true, dienstnummer_bestaetigt: false }).success).toBe(false);
    const refused = op({ dienstnummer: true });
    expect(JSON.stringify((refused as any).error.issues)).toContain("dienstnummer_bestaetigt");
    expect(op({ dienstnummer: true, dienstnummer_bestaetigt: true }).success).toBe(true);
    expect(op({ dienstnummer: false }).success).toBe(true);
  });
  test("update and add do not carry the flag (no way around the confirmation)", () => {
    expect(parse(CONTACTS, { operation: "update", contact_id: contact, changes: { dienstnummer: true } }).success).toBe(false);
    expect(parse(CONTACTS, { operation: "add", event_id: fest, contact: { area_id: area, name: "X", dienstnummer: true } }).success).toBe(false);
  });
  test("a critical write on the route of update, confirmed when setting only", () => {
    const def = K8_ACTION_DEFINITIONS[CONTACTS].operations.dienstnummer!;
    expect(def.risk_class).toBe("critical_write");
    expect(def.execution_gate).toBe("event_confirmation");
    expect(def.backend_routes.some((r) => r.method === "PATCH" && r.normalized_path_template === "/events/contacts/{contact_id}")).toBe(true);
  });
  test("PATCH body carries the flag and the confirmation; taking it back sends no confirmation", async () => {
    const answers = { [`PATCH /events/contacts/${contact}`]: { id: contact, dienstnummer: true } };
    const set = await run(CONTACTS, { operation: "dienstnummer", contact_id: contact, dienstnummer: true, dienstnummer_bestaetigt: true }, answers);
    expect(set.requests.find((r) => r.method === "PATCH")).toMatchObject({ path: `/events/contacts/${contact}`, body: { dienstnummer: true, dienstnummer_bestaetigt: true } });
    const back = await run(CONTACTS, { operation: "dienstnummer", contact_id: contact, dienstnummer: false }, { [`PATCH /events/contacts/${contact}`]: { id: contact, dienstnummer: false } });
    expect(back.requests.find((r) => r.method === "PATCH").body).toEqual({ dienstnummer: false });
  });
  test("422 dienstnummer_nur_ohne_mitglied and bestaetigung_fehlt carry their reasons", async () => {
    for (const [detail, reason] of [["dienstnummer_nur_ohne_mitglied", "contact_dienstnummer_member"], ["bestaetigung_fehlt", "contact_dienstnummer_confirmation_missing"]] as const) {
      const refused = createConnectorError({ code: "VALIDATION_FAILED", message: "refused", request_id: "synthetic", retryable: false, detail });
      const { error } = await run(CONTACTS, { operation: "dienstnummer", contact_id: contact, dienstnummer: true, dienstnummer_bestaetigt: true }, { [`PATCH /events/contacts/${contact}`]: refused });
      expect(error.detail).toBe(reason);
    }
  });
  test("K28: the stored contact answers with the flag as sent; an older service that ignores it counts as not saved", () => {
    const check = K8_ACTION_SCHEMAS[CONTACTS].results!.dienstnummer!;
    const sent = { operation: "dienstnummer", contact_id: contact, dienstnummer: true, dienstnummer_bestaetigt: true };
    expect(check({ id: contact, dienstnummer: true }, sent as any)).toBe(true);
    expect(check({ id: contact, dienstnummer: false }, sent as any)).toBe(false);
    expect(check({ id: contact }, sent as any)).toBe(false);
    expect(check({ id: contact, dienstnummer: false }, { ...sent, dienstnummer: false } as any)).toBe(true);
  });
});
