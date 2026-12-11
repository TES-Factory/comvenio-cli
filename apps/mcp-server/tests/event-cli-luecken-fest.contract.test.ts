// CLI gaps of the festival page found in the DEV simulation of 2026-12-11:
// - B-19: festival requests (contract event-anfrage v1 § 3.3, § 3.6, § 4, § 4.4; v1.1): the club's
//   page "Festanfragen" had no action. cai.event.39.festival_requests reads, sets the status,
//   takes a sponsor request over and deletes, through the club-service routes of § 3.3.
// - B-20: the live status (event-live-status v1 § 5, v1.1, v1.2) could be checked only in a
//   skeleton preview in the browser. cai.event.38 live reads the public route the page reads.
// - B-16: cai.event.38 program on a festival read only the festival's own items, while the page's
//   programme anchor shows the programmes of the published festival days (web-page
//   quellenEvent.ts programmPunkte). The anchor check now shows the same set as the page.
import { describe, expect, test } from "bun:test";

import { isConnectorError } from "@comvenio/comvenio-client";
import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import { availableIn } from "../src/domain-runtime.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const area = "33333333-3333-4333-8333-333333333333";
const dayOne = "44444444-4444-4444-8444-444444444444";
const dayTwo = "55555555-5555-4555-8555-555555555555";
const row = "66666666-6666-4666-8666-666666666666";
const department = "77777777-7777-4777-8777-777777777777";
const advertiser = "88888888-8888-4888-8888-888888888888";
const foreignDay = "99999999-9999-4999-8999-999999999999";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];

const REQUESTS = "cai.event.39.festival_requests" as const;
const ANCHOR = "cai.event.38.public_anchor_sources" as const;
const listPath = `/clubs/${club}/event-anfragen`;

function fakeClient(answers: Record<string, unknown>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      if (r.method === "GET" && r.path === `/events/${event}`) return { id: event, club_id: club, title: "Gründungsfest" };
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}
const parse = (action: keyof typeof K8_ACTION_SCHEMAS, raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[action].input.safeParse({ club_id: club, ...raw });
async function run(action: Args[0], raw: Record<string, unknown>, answers: Record<string, unknown> = {}) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const result = await executeK8Operation(action, raw.operation as string, input, context, client);
  const parsed = K8_ACTION_SCHEMAS[action].output.safeParse(result);
  expect(parsed.success).toBe(true);
  return { result: parsed.data as any, requests: requests.filter((r) => !(r.method === "GET" && r.path === `/events/${event}`)) };
}
async function preview(raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const definition = K8_ACTION_DEFINITIONS[REQUESTS];
  const { client, requests } = fakeClient(answers);
  const input = K8_ACTION_SCHEMAS[REQUESTS].input.parse({ club_id: club, ...raw }) as any;
  const result = await buildEventPreview(definition, definition.operations[raw.operation as string]!, input, context, client);
  return { result, requests };
}

/** A row as the club-service answers it (§ 3.3 "Zeile"). */
const sponsorRow = {
  id: row, event_id: event, fest_titel: "Gründungsfest 2027", zweck: "sponsor", status: "offen",
  firma: "Brauerei Beispiel GmbH", name: "Erika Musterfrau", email: "erika@example.org", telefon: "+49 170 1234567",
  nachricht: "Wir möchten das Festzelt unterstützen.", abgesendet_at: "2026-12-11T10:00:00+01:00",
  letzte_antwort_at: null, loeschen_faellig_at: "2028-01-20T00:00:00+01:00",
};
const PERSONAL = ["Erika", "erika@example.org", "1234567", "Brauerei", "Festzelt unterstützen"];
const noPersonalData = (value: unknown) => {
  const text = JSON.stringify(value);
  for (const fragment of PERSONAL) expect(text).not.toContain(fragment);
};

describe("B-19 cai.event.39.festival_requests: the club's side of event-anfrage v1 § 3.3", () => {
  test("routes, risks, rights and DEV only", () => {
    const ops = K8_ACTION_DEFINITIONS[REQUESTS].operations;
    expect(Object.keys(ops).sort()).toEqual(["delete", "list", "status", "take_over"]);
    const routes = (name: string) => ops[name]!.backend_routes.map((r) => `${r.method} ${r.service} ${r.normalized_path_template} ${r.purpose}`);
    expect(routes("list")).toEqual(["GET club /clubs/{club_id}/event-anfragen read"]);
    // event-anfrage v1.2 § 4: a repeat of status reads the list first (the right at this row).
    expect(routes("status")).toEqual([
      "GET club /clubs/{club_id}/event-anfragen preflight",
      "PATCH club /clubs/{club_id}/event-anfragen/{anfrage_id} mutation",
    ]);
    expect(routes("take_over")).toEqual([
      "GET club /clubs/{club_id}/event-anfragen preflight",
      "POST club /clubs/{club_id}/event-anfragen/{anfrage_id}/uebernehmen mutation",
    ]);
    expect(routes("delete")).toEqual([
      "GET club /clubs/{club_id}/event-anfragen preflight",
      "DELETE club /clubs/{club_id}/event-anfragen/{anfrage_id} mutation",
    ]);
    expect(ops.list!.risk_class).toBe("read");
    expect(ops.status!.risk_class).toBe("reversible_write");
    // § 4.4: the content leaves the request for good; § 4.1: a deleted request is gone for the club.
    expect(ops.take_over!.risk_class).toBe("critical_write");
    expect(ops.delete!.risk_class).toBe("critical_write");
    for (const op of Object.values(ops)) {
      // v1.2 § 1.1, § 4: manage_events reads and handles, take_over needs manage_sponsors as well;
      // the service decides per row (event-anfrage-v12-cli.contract.test.ts).
      expect(op.permission_policy.all_of).toContain("manage_events");
      expect(op.permission_policy.any_of).toEqual([]);
      expect(op.external_effect === "none" || op.external_effect === "comvenio_private").toBe(true);
    }
    expect(availableIn(REQUESTS, "development")).toBe(true);
    expect(availableIn(REQUESTS, "production")).toBe(false);
  });

  test("list without content: the request is named, nobody's data leaves the service answer", async () => {
    const { result, requests } = await run(REQUESTS, { operation: "list" }, { [`GET ${listPath}`]: [sponsorRow] });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: "GET", service: "club", path: listPath, query: { status: "offen" } });
    expect(result).toEqual({
      inhalt: false,
      items: [{
        id: row, event_id: event, fest_titel: "Gründungsfest 2027", zweck: "sponsor", status: "offen",
        abgesendet_at: sponsorRow.abgesendet_at, letzte_antwort_at: null, loeschen_faellig_at: sponsorRow.loeschen_faellig_at,
      }],
    });
    noPersonalData(result);
  });

  test("list with content shows the row of § 3.3 and passes the filters", async () => {
    const { result, requests } = await run(REQUESTS, { operation: "list", inhalt: true, event_id: event, zweck: "sponsor", status: "alle" }, { [`GET ${listPath}`]: [{ ...sponsorRow, internal: "x" }] });
    expect(requests[0].query).toEqual({ status: "alle", event_id: event, zweck: "sponsor" });
    expect(result.inhalt).toBe(true);
    expect(result.items[0]).toEqual(sponsorRow);
  });

  test("the filters are those of the route", () => {
    expect(parse(REQUESTS, { operation: "list", zweck: "werbung" }).success).toBe(false);
    expect(parse(REQUESTS, { operation: "list", status: "geloescht" }).success).toBe(false);
    expect(parse(REQUESTS, { operation: "list", email: "erika@example.org" }).success).toBe(false);
  });

  test("status: answered on a day, or open again; the answer carries no content", async () => {
    const answered = { ...sponsorRow, status: "beantwortet", letzte_antwort_at: "2026-12-12T00:00:00+01:00" };
    const { result, requests } = await run(REQUESTS, { operation: "status", anfrage_id: row, status: "beantwortet", antwort_am: "2026-12-11" }, { [`PATCH ${listPath}/${row}`]: answered });
    expect(requests[0]).toMatchObject({ method: "PATCH", service: "club", path: `${listPath}/${row}`, body: { status: "beantwortet", antwort_am: "2026-12-11" } });
    expect(result).toEqual({ id: row, zweck: "sponsor", status: "beantwortet", letzte_antwort_at: answered.letzte_antwort_at, loeschen_faellig_at: answered.loeschen_faellig_at, faellig: false });
    noPersonalData(result);
    const reopened = await run(REQUESTS, { operation: "status", anfrage_id: row, status: "offen" }, { [`PATCH ${listPath}/${row}`]: sponsorRow });
    expect(reopened.requests[0].body).toEqual({ status: "offen" });
    // § 3.6: a change that makes the row due answers without content.
    const due = await run(REQUESTS, { operation: "status", anfrage_id: row, status: "beantwortet", antwort_am: "2026-12-11" }, { [`PATCH ${listPath}/${row}`]: { id: row, faellig: true } });
    expect(due.result).toEqual({ id: row, faellig: true });
  });

  test("status: the day only with beantwortet, as a calendar date", () => {
    expect(parse(REQUESTS, { operation: "status", anfrage_id: row, status: "beantwortet" }).success).toBe(false);
    expect(parse(REQUESTS, { operation: "status", anfrage_id: row, status: "offen", antwort_am: "2026-12-11" }).success).toBe(false);
    expect(parse(REQUESTS, { operation: "status", anfrage_id: row, status: "beantwortet", antwort_am: "11.12.2026" }).success).toBe(false);
    expect(parse(REQUESTS, { operation: "status", anfrage_id: row, status: "beantwortet", antwort_am: "2026-02-30" }).success).toBe(false);
    // Correction of contact data (§ 3.6 berichtigung) is not offered by the CLI.
    expect(parse(REQUESTS, { operation: "status", anfrage_id: row, status: "offen", berichtigung: { name: "X" } }).success).toBe(false);
  });

  test("take_over: the preview names the request without its content and says what happens", async () => {
    const { result, requests } = await preview({ operation: "take_over", anfrage_id: row, club_department_id: department }, { [`GET ${listPath}`]: [sponsorRow] });
    expect(requests[0]).toMatchObject({ method: "GET", service: "club", path: listPath, query: { status: "alle", zweck: "sponsor" } });
    expect(result.subject).toBe("Sponsoranfrage zu „Gründungsfest 2027“");
    expect(result.safe_summary).toContain("Sponsorenverwaltung");
    expect(result.safe_summary).toContain("keine Werbeeinwilligung");
    expect(result.effects).toContainEqual({ type: "destructive_change", recoverable: false });
    noPersonalData(result);
  });

  test("take_over sends the department and answers the service's three fields", async () => {
    const done = { id: row, uebernommen_at: "2026-12-11T12:00:00+01:00", advertiser_id: advertiser };
    const { result, requests } = await run(REQUESTS, { operation: "take_over", anfrage_id: row, club_department_id: department }, { [`POST ${listPath}/${row}/uebernehmen`]: done });
    expect(requests[0]).toMatchObject({ method: "POST", service: "club", body: { club_department_id: department } });
    expect(result).toEqual(done);
  });

  test("a request the person cannot read or that is gone: the preview refuses before any write", async () => {
    const error = await preview({ operation: "delete", anfrage_id: row }, { [`GET ${listPath}`]: [] }).then(() => null, (e) => e);
    expect(isConnectorError(error)).toBe(true);
    expect(error.detail).toBe("festival_request_not_found");
    expect(publicReasonSentence("NOT_FOUND", "festival_request_not_found", "de")).toContain("Festanfrage");
    // take_over looks only among sponsor requests (§ 4.4): a contact request is not found.
    const contact = await preview({ operation: "take_over", anfrage_id: row, club_department_id: department }, { [`GET ${listPath}`]: [{ ...sponsorRow, zweck: "kontakt" }] }).then(() => null, (e) => e);
    expect(contact.detail).toBe("festival_request_not_found");
  });

  test("delete: soft or final, said in the preview; the answer names the request only", async () => {
    const soft = await preview({ operation: "delete", anfrage_id: row }, { [`GET ${listPath}`]: [sponsorRow] });
    expect(soft.result.safe_summary).toContain("30 Tagen");
    const final = await preview({ operation: "delete", anfrage_id: row, endgueltig: true }, { [`GET ${listPath}`]: [sponsorRow] });
    expect(final.result.safe_summary).toContain("sofort endgültig");
    noPersonalData([soft.result, final.result]);
    const { result, requests } = await run(REQUESTS, { operation: "delete", anfrage_id: row, endgueltig: true }, { [`DELETE ${listPath}/${row}`]: null });
    expect(requests[0]).toMatchObject({ method: "DELETE", service: "club", query: { endgueltig: "true" } });
    expect(result).toEqual({ deleted: true, id: row });
    const softRun = await run(REQUESTS, { operation: "delete", anfrage_id: row }, { [`DELETE ${listPath}/${row}`]: null });
    expect(softRun.requests[0].query).toEqual({ endgueltig: "false" });
  });

  test("the service's 404 and 409 reach the caller as reviewed reasons", async () => {
    const refusedWith = async (operation: string, raw: Record<string, unknown>, path: string, code: "NOT_FOUND" | "CONFLICT", detail: string) => {
      const answer = createConnectorError({ code, message: "refused", request_id: "synthetic", retryable: false, detail });
      return run(REQUESTS, { operation, anfrage_id: row, ...raw }, { [path]: answer }).then(() => null, (e) => e);
    };
    const gone = await refusedWith("status", { status: "offen" }, `PATCH ${listPath}/${row}`, "NOT_FOUND", "nicht_gefunden");
    expect(gone).toMatchObject({ code: "NOT_FOUND", detail: "festival_request_not_found" });
    const target = await refusedWith("take_over", { club_department_id: department }, `POST ${listPath}/${row}/uebernehmen`, "CONFLICT", "ziel_ungueltig");
    expect(target).toMatchObject({ code: "CONFLICT", detail: "festival_request_target_invalid" });
    expect(publicReasonSentence("CONFLICT", "festival_request_target_invalid", "de")).toContain("Abteilung");
  });
});

describe("B-20 cai.event.38 live: the live status the page reads", () => {
  const live = {
    jetzt: "2027-06-18T21:30:00+02:00", phase: "LIVE", gueltig_bis: "2027-06-18T21:45:00+02:00",
    heute_day_event_id: dayOne, festkalendertag: "2027-06-18", gekuerzt: false,
    festtage: [{ day_event_id: dayOne, status: "heute", jetzt_titel: "Trio Voigas", jetzt_ort: "Festzelt", jetzt_weitere: 0 }],
    areas: [{ area_id: area, status: "offen", offen_bis: "2027-06-19T01:00:00+02:00", oeffnet_um: null, jetzt_titel: "Trio Voigas", heute_fenster: [{ von: "2027-06-18T20:00:00+02:00", bis: "2027-06-19T01:00:00+02:00" }], heute_von: "2027-06-18T20:00:00+02:00", heute_bis: "2027-06-19T01:00:00+02:00", heute_weitere: 0 }],
    program: [{ item_id: row, status: "laeuft" }],
  };

  test("route, read only, event of the selected club first", () => {
    const op = K8_ACTION_DEFINITIONS[ANCHOR].operations.live!;
    expect(op.risk_class).toBe("read");
    expect(op.backend_routes.map((r) => `${r.method} ${r.service} ${r.normalized_path_template} ${r.purpose}`)).toEqual([
      "GET event /events/{event_id} preflight",
      "GET event /public/events/{event_id}/live read",
    ]);
  });

  test("live answers the service's status with its fields", async () => {
    const { result, requests } = await run(ANCHOR, { operation: "live", event_id: event }, { [`GET /public/events/${event}/live`]: live });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: "GET", service: "event", path: `/public/events/${event}/live` });
    expect(requests[0].query).toBeUndefined();
    expect(result).toEqual({ quelle: "live", item: live });
  });

  test("the public route takes no moment (event-live-status v1 § 5): zeitpunkt is refused", () => {
    expect(parse(ANCHOR, { operation: "live", event_id: event }).success).toBe(true);
    expect(parse(ANCHOR, { operation: "live", event_id: event, zeitpunkt: "2027-06-18T21:30:00+02:00" }).success).toBe(false);
  });
});

describe("B-16 cai.event.38 program: the same set as the page's programme anchor", () => {
  const item = (id: string, eventId: string, extra: Record<string, unknown>) => ({ id, event_id: eventId, area_id: null, title: `Punkt ${id.slice(0, 2)}`, sort_order: 0, ...extra });
  const a = "a1111111-1111-4111-8111-111111111111";
  const b = "b2222222-2222-4222-8222-222222222222";
  const c = "c3333333-3333-4333-8333-333333333333";
  const d = "d4444444-4444-4444-8444-444444444444";
  const e = "e5555555-5555-4555-8555-555555555555";

  test("a festival with days shows the programmes of the days in day order, not its own items", async () => {
    const { result, requests } = await run(ANCHOR, { operation: "program", event_id: event }, {
      // The service answers the days by start; the page orders them by start as well.
      [`GET /public/events/${event}/children`]: [
        { id: dayTwo, title: "Samstag", start_time: "2027-06-19T10:00:00+02:00" },
        { id: dayOne, title: "Freitag", start_time: "2027-06-18T18:00:00+02:00" },
      ],
      [`GET /public/events/${dayOne}/program-items`]: [
        item(b, dayOne, { start_time: "2027-06-18T21:00:00+02:00", sort_order: 0 }),
        item(a, dayOne, { start_time: "2027-06-18T19:00:00+02:00", sort_order: 5 }),
        // Without time and time label the page leaves an item out (ProgrammSection).
        item(e, dayOne, {}),
      ],
      [`GET /public/events/${dayTwo}/program-items`]: [
        item(d, dayTwo, { time_label: "ab Mittag", sort_order: 1 }),
        item(c, dayTwo, { start_time: "2027-06-19T11:00:00+02:00", sort_order: 2 }),
      ],
    });
    expect(requests.map((r) => r.path)).toEqual([
      `/public/events/${event}/children`, `/public/events/${dayOne}/program-items`, `/public/events/${dayTwo}/program-items`,
    ]);
    expect(requests.some((r) => r.path === `/public/events/${event}/program-items`)).toBe(false);
    expect(result.quelle).toBe("program");
    expect(result.items.map((i: any) => i.id)).toEqual([a, b, c, d]);
    expect(result.items.map((i: any) => i.event_id)).toEqual([dayOne, dayOne, dayTwo, dayTwo]);
  });

  test("an event without days shows its own programme, ordered like the page", async () => {
    const { result, requests } = await run(ANCHOR, { operation: "program", event_id: event, area_id: area }, {
      [`GET /public/events/${event}/children`]: [],
      [`GET /public/events/${event}/program-items`]: [
        item(b, event, { start_time: "2027-06-18T21:00:00+02:00" }),
        item(a, event, { start_time: "2027-06-18T19:00:00+02:00" }),
        item(e, event, {}),
      ],
    });
    expect(requests.at(-1)).toMatchObject({ path: `/public/events/${event}/program-items`, query: { area_id: area } });
    expect(result.items.map((i: any) => i.id)).toEqual([a, b]);
  });

  test("day_event_id: a published day reads only that day; another id gives nothing", async () => {
    const days = [{ id: dayOne, title: "Freitag", start_time: "2027-06-18T18:00:00+02:00" }];
    const one = await run(ANCHOR, { operation: "program", event_id: event, day_event_id: dayOne, area_id: area }, {
      [`GET /public/events/${event}/children`]: days,
      [`GET /public/events/${dayOne}/program-items`]: [item(a, dayOne, { start_time: "2027-06-18T19:00:00+02:00" })],
    });
    expect(one.requests.map((r) => r.path)).toEqual([`/public/events/${event}/children`, `/public/events/${dayOne}/program-items`]);
    expect(one.requests[1].query).toEqual({ area_id: area });
    expect(one.result.items.map((i: any) => i.id)).toEqual([a]);
    const none = await run(ANCHOR, { operation: "program", event_id: event, day_event_id: foreignDay }, { [`GET /public/events/${event}/children`]: days });
    expect(none.result).toEqual({ quelle: "program", items: [] });
    expect(none.requests.some((r) => r.path.endsWith("/program-items"))).toBe(false);
  });

  test("moments stay those of the named event, as the page's moments anchor reads them", async () => {
    const { requests } = await run(ANCHOR, { operation: "moments", event_id: event }, { [`GET /public/event-feed/${event}/anker`]: [] });
    expect(requests.map((r) => r.path)).toEqual([`/public/event-feed/${event}/anker`]);
  });
});
