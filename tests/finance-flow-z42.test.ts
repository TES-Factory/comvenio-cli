import { describe, expect, test } from "bun:test";
import { minimizeEntry, redactFinanceValue } from "../apps/mcp-server/src/tools/finance/privacy.ts";
import {
  BOUND_ENV, bookedCents, caseProblem, checkSoll, codeOf, collisions, createdOpenItem, DEV_CONNECTOR_URL, devProblem, entryIdOf, expectedChecks, finalCosts,
  foreignPlans, holds, KNOWN_CODES, loadDataset, loanProblem, op2Problem, orderProblem, ownLoanPositions, proofProblem, readCoverage, readLiquidity,
  readYearEndLiquidity, RESERVED_YEARS, reversalProblem, shift, shownValue, SOLL, storedPositions, takeOverPositions, unclearCents, yearProblem,
  type Get, type Snapshot,
} from "../scripts/finance-flow-z42";

// Goal Z4, stage Z4.2 (finanz-fluss v1.3 § 4): the expected values of the DEV run come only from
// the contract and the data set K21; they must agree with each other and with the data set.
describe("finance-flow-z42", () => {
  test("expected values agree with each other", () => {
    expect(checkSoll()).toEqual([]);
  });

  // Without the data set this comparison is skipped and shown as skipped, never green.
  const dataset = loadDataset();
  test.skipIf(!dataset)("expected values match the data set K21", () => {
    expect(checkSoll(dataset)).toEqual([]);
  });

  test.skipIf(!dataset)("a wrong value is caught against the data set", () => {
    const before = SOLL.coverage.year_end.secured.missing_cents;
    SOLL.coverage.year_end.secured.missing_cents = before + 1;
    try {
      expect(checkSoll(dataset).length).toBeGreaterThan(0);
    } finally {
      SOLL.coverage.year_end.secured.missing_cents = before;
    }
    const balance = SOLL.liquidity.year_end.balance_cents;
    SOLL.liquidity.year_end.balance_cents = balance - 1;
    try {
      expect(checkSoll(dataset)).toEqual([`Liquidität 31.12. Bestand: hier ${balance - 1}, erwartet ${balance}`]);
    } finally {
      SOLL.liquidity.year_end.balance_cents = balance;
    }
  });

  test("a wrong value is caught offline by the arithmetic", () => {
    const own = SOLL.coverage.mid.expected.own_need_cents;
    SOLL.coverage.mid.expected.own_need_cents = own + 1;
    try {
      expect(checkSoll().length).toBeGreaterThan(0);
    } finally {
      SOLL.coverage.mid.expected.own_need_cents = own;
    }
  });

  test("stand-in years: free, consecutive, 4·n years after 2026", () => {
    expect(yearProblem(2030)).toBeNull();
    expect(yearProblem(2014)).toBeNull(); // the default
    expect(yearProblem(2017)).toContain("4·n");
    expect(yearProblem(2026)).toContain("anderen Lauf");
    expect(yearProblem(2018)).toContain("anderen Lauf"); // 2019 follows
    expect(yearProblem(2031)).toContain("4·n");
    expect(yearProblem(Number.NaN)).toContain("Jahreszahl");
    expect(RESERVED_YEARS).toEqual([2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027]);
    expect(shift("2026-02-28")).toBe("2014-02-28");
    expect(shift("2027-01-31")).toBe("2015-01-31");
    expect(shift("2046-04-30")).toBe("2034-04-30");
  });
});

// Gegenlesen 704caf8d..51b24773 (codex, round 1): the guards of the DEV run, without any call.
const DEV = "57eb2f95-238c-4f3f-a932-aa8e20959510";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const RUN = { year: 2030, next: 2031, notes: "[Fluss Z4.2] Ersatzhaushalt für den Nachweis Z4.2 (2030/2031)" };
const empty = (): Snapshot => ({ plans: [], planShown: {}, accounts: [], projects: [], positions: {}, openItems: {}, entries: {} });
// A position of the plan list (no map in the hub) with its project link, as the club-wide right reads it.
const position = (n: number, plan: number, target: number, type: string, fn: string, year: number) =>
  ({ id: id(n), finance_plan_id: id(plan), name: "Posten", flow_link: { target_type: type, target_id: id(target), function: fn, slice_year: year, title: "Titel" } });
// A row of the entry list exactly as the connector answers it (cai.finance.15.entry_list → minimizeEntry).
const listed = (n: number, positionN: number, extra: object = {}) => minimizeEntry({
  id: id(n), budget_position_id: id(positionN), finance_plan_id: id(4), money_account_id: id(10), entry_number: n, description: `[Fluss Z4.2] E${n}`,
  revenue_cents: 240_000, expense_cents: null, booking_date: "2030-03-01", reversed_by_entry_id: null, created_at: "2030-03-01T10:00:00Z", ...extra,
}) as any;

describe("finance-flow-z42: Gegenstelle DEV (Befund 4)", () => {
  const who = { clubId: DEV, environment: "dev", gatewayBaseUrl: "https://apidev.comvenio.app", connectorUrl: "https://mcpdev.comvenio.app/cli" };
  test("nur Verein, Umgebung, API-Basis und Connector von DEV zusammen binden", () => {
    expect(devProblem(who)).toBeNull();
    expect(devProblem({ ...who, clubId: id(1) })).toContain("DEV-Verein");
    expect(devProblem({ ...who, environment: "prod" })).toContain("DEV");
    // A sign-in named dev with the same club, but the API or the connector of PROD, never writes.
    expect(devProblem({ ...who, gatewayBaseUrl: "https://api.comvenio.app" })).toContain("API-Basis");
    expect(devProblem({ ...who, connectorUrl: "https://mcp.comvenio.app/cli" })).toContain("Connector");
    expect(devProblem({ ...who, connectorUrl: undefined })).toContain("Connector");
    expect(devProblem({ ...who, gatewayBaseUrl: "https://apidev.comvenio.app.example.org" })).toContain("API-Basis");
  });
});

describe("finance-flow-z42: Kollisionen vor dem ersten Schreiben (Befunde 1, 3, 5, 11)", () => {
  test("erster Lauf ohne fremde Objekte: frei", () => {
    expect(collisions({ ...empty(), plans: [{ id: id(9), year: 2026, period_end: "2026-12-31" }] }, {}, RUN)).toEqual([]);
  });

  test("fremde Haushalte beider Ersatzjahre und jeder spätere Vereinsplan stoppen", () => {
    const plans = [{ id: id(1), year: 2030, period_end: "2030-12-31" }, { id: id(2), year: 2035, period_end: "2035-12-31" }, { id: id(3), year: 2032, department_id: id(8) }];
    const found = collisions({ ...empty(), plans }, {}, RUN);
    expect(found).toContain("Vereinshaushalt 2030 ohne Kennung im state");
    expect(found.some((f) => f.startsWith("Folgehaushalt 2035 nach dem zweiten Ersatzjahr"))).toBe(true);
    expect(found).toHaveLength(2);
    // A later plan stops even a run whose own two plans exist (findings 5).
    const own = { plan_2030: id(4), plan_2031: id(5) };
    const shown = { [id(4)]: { year: 2030, notes: RUN.notes }, [id(5)]: { year: 2031, notes: RUN.notes } };
    const later = collisions({ ...empty(), plans: [{ id: id(4), year: 2030 }, { id: id(5), year: 2031 }, { id: id(6), year: 2032 }], planShown: shown }, own, RUN);
    expect(later).toEqual(["Folgehaushalt 2032 nach dem zweiten Ersatzjahr (Kontoanfänge würden dort fortgeschrieben)"]);
  });

  test("Wiederaufnahme: alles Vorhandene gegen den state, fremde Posten, Quellen, Darlehen, Vorgang, Bescheide", () => {
    const st = {
      plan_2030: id(4), plan_2031: id(5), account: id(10), project: id(11), items: { rohbau: id(12) }, sources: { zuschuss: id(13), darlehen: id(14) },
      case: id(15), decision_BSD1: id(16), loan: id(17), take_over_first: { "rohbau:COST": id(18) }, entries: { E01: id(19) },
      rate_1: { id: id(20), interest_entry_id: id(21), principal_entry_id: id(22) },
    };
    const base: Snapshot = {
      plans: [{ id: id(4), year: 2030 }, { id: id(5), year: 2031 }], planShown: { [id(4)]: { year: 2030, notes: RUN.notes }, [id(5)]: { year: 2031, notes: RUN.notes } },
      accounts: [{ id: id(10) }], projects: [{ id: id(11) }], items: [{ id: id(12) }], sources: [{ id: id(13) }, { id: id(14) }],
      loans: [{ id: id(17), funding_source_id: id(14) }], caseShown: { id: id(15), investment_plan_id: id(11), funding_source_id: id(13) }, decisions: [{ id: id(16) }],
      positions: { [id(4)]: [position(18, 4, 12, "INVESTMENT_ITEM", "COST", 2030)], [id(5)]: [] }, openItems: { [id(4)]: [], [id(5)]: [] },
      // The entry list as the connector answers it: entry_id and position_id (privacy.ts minimizeEntry).
      entries: { [id(18)]: [listed(19, 18), listed(21, 18), listed(22, 18)] },
    };
    expect(collisions(base, st, RUN)).toEqual([]);
    const cases: Array<[Partial<Snapshot>, string]> = [
      [{ items: [{ id: id(12) }, { id: id(30) }] }, "Investitionsposten ohne Kennung im state"],
      [{ sources: [{ id: id(13) }, { id: id(14) }, { id: id(31) }] }, "Finanzierungsquelle ohne Kennung im state"],
      [{ loans: [{ id: id(17), funding_source_id: id(13) }] }, "Darlehen: nicht genau das Darlehen des state an der Darlehensquelle"],
      [{ caseShown: { id: id(15), investment_plan_id: id(11), funding_source_id: id(14) } }, "Fördervorgang des state gehört nicht zur Zuschussquelle des Vorhabens"],
      [{ decisions: [{ id: id(16) }, { id: id(32) }] }, "Bescheid ohne Kennung im state"],
      [{ positions: { [id(4)]: [position(18, 4, 12, "INVESTMENT_ITEM", "COST", 2030), { id: id(33) }], [id(5)]: [] } }, "Haushaltsposten im Haushalt 2030 ohne Kennung im state"],
      [{ openItems: { [id(4)]: [{ id: id(34) }], [id(5)]: [] } }, "Offener Posten im Haushalt 2030 ohne Kennung im state"],
      [{ entries: { [id(18)]: [listed(19, 18), listed(35, 18)] } }, "Buchung auf einem Posten des Laufs ohne Kennung im state"],
      [{ planShown: { [id(4)]: { year: 2030, notes: "fremd" }, [id(5)]: { year: 2031, notes: RUN.notes } } }, "Haushalt 2030 des Laufs fehlt oder gehört nicht zu diesem Lauf"],
      [{ accounts: [{ id: id(10) }, { id: id(36) }] }, "Konto des Laufs: nicht genau das Objekt des state"],
    ];
    for (const [change, message] of cases) expect(collisions({ ...base, ...change }, st, RUN), message).toEqual([message]);
    // OP2 is the run's own open item only between BSD2 and its settling.
    const op2 = { openItems: { [id(4)]: [{ id: id(40) }], [id(5)]: [] } };
    expect(collisions({ ...base, ...op2 }, { ...st, decision_BSD2: { id: id(41), op2: id(40) } }, RUN)).toEqual([]);
    expect(collisions({ ...base, ...op2, decisions: [{ id: id(16) }, { id: id(41) }] }, { ...st, decision_BSD2: { id: id(41), op2: id(40) }, op2_settled: true }, RUN)).toEqual(["Offener Posten im Haushalt 2030 ohne Kennung im state"]);
  });

  test("ein Fördervorgang an der Zuschussquelle ohne Kennung im state stoppt", () => {
    expect(collisions({ ...empty(), projects: [{ id: id(11) }], sources: [{ id: id(13) }], grantCase: id(50) }, { project: id(11), sources: { zuschuss: id(13) } }, RUN))
      .toEqual(["Fördervorgang an der Zuschussquelle ohne Kennung im state"]);
  });

  test("Kollisionsmeldungen nennen feste Bezeichnungen, nie Titel", () => {
    const snap = { ...empty(), accounts: [{ id: id(1), name: "Konto Max Muster" }], projects: [{ id: id(2), title: "Anbau für Max Muster" }] };
    const found = collisions(snap, {}, RUN);
    expect(found).toEqual(["Konto des Laufs ohne Kennung im state", "Vorhaben des Laufs ohne Kennung im state"]);
    expect(JSON.stringify(found)).not.toContain("Muster");
  });

  test("Übernahme: eine schon übernommene Zeile bricht ab, ohne etwas zu übernehmen (Befund 3)", () => {
    const targets = { rohbau: id(1), zuschuss: id(2) };
    const fresh = { lines: [{ target_id: id(1), function: "COST", positions: [{ id: id(3) }] }, { target_id: id(2), function: "GRANT", positions: [{ id: id(4) }] }] };
    expect(takeOverPositions(fresh, targets, 2030)).toEqual({ "rohbau:COST": id(3), "zuschuss:GRANT": id(4) });
    const taken = { lines: [fresh.lines[0], { ...fresh.lines[1], already_taken_over: true }] };
    expect(() => takeOverPositions(taken, targets, 2030)).toThrow("bestand schon");
  });
});

describe("finance-flow-z42: gespeicherte Kennungen vor Storno, Bescheid und Rate (Befund 2)", () => {
  // The detail as the hub answers it (`detail entry`, redactFinanceValue of EntryDetail).
  const entry = { id: id(1), finance_plan_id: id(2), budget_position_id: id(3), money_account_id: id(4), revenue_cents: 240_000, expense_cents: null,
    booking_date: "2030-03-15", description: "[Fluss Z4.2] E06", reversed_by_entry_id: null, reversal_of_entry_id: null, document_group_id: null, created_by: id(99) };
  const detail = (e: object = {}) => redactFinanceValue({ entry: { ...entry, ...e }, plan: { id: id(2), label: "Haushalt", status: "ACTIVE" }, money_account: { id: id(4), name: "Konto" } }) as any;
  const expect_ = { id: id(1), plan: id(2), position: id(3), account: id(4), cents: 240_000, booking_date: "2030-03-15", description: "[Fluss Z4.2] E06" };
  test("Storno nur auf der eigenen Buchung in Haushalt, Posten, Konto, Betrag, Tag und Beschreibung", () => {
    expect(reversalProblem(detail(), expect_)).toBeNull();
    expect(reversalProblem(undefined, expect_)).toContain("nicht die Buchung des state");
    expect(reversalProblem(detail({ finance_plan_id: id(9) }), expect_)).toContain("Haushalt");
    expect(reversalProblem(detail({ budget_position_id: id(9) }), expect_)).toContain("Posten");
    expect(reversalProblem(detail({ money_account_id: id(9) }), expect_)).toContain("Konto");
    expect(reversalProblem(detail({ revenue_cents: 240_001 }), expect_)).toContain("Betrag");
    expect(reversalProblem(detail({ reversed_by_entry_id: id(9) }), expect_)).toContain("schon storniert");
    expect(reversalProblem(detail({ reversal_of_entry_id: id(9) }), expect_)).toContain("selbst ein Storno");
    expect(reversalProblem(detail({ document_group_id: id(9) }), expect_)).toContain("Zahlungsgruppe");
  });
  test("Bescheid nur am Fördervorgang der Zuschussquelle, Rate nur am Darlehen der Darlehensquelle", () => {
    const c = { id: id(1), investment_plan_id: id(2), funding_source_id: id(3) };
    expect(caseProblem(c, { id: id(1), project: id(2), source: id(3) })).toBeNull();
    expect(caseProblem({ ...c, funding_source_id: id(9) }, { id: id(1), project: id(2), source: id(3) })).not.toBeNull();
    expect(caseProblem({ ...c, investment_plan_id: id(9) }, { id: id(1), project: id(2), source: id(3) })).not.toBeNull();
    expect(loanProblem([{ id: id(5), funding_source_id: id(6) }], { id: id(5), source: id(6) })).toBeNull();
    expect(loanProblem([{ id: id(5), funding_source_id: id(7) }], { id: id(5), source: id(6) })).not.toBeNull();
    expect(loanProblem([], { id: id(5), source: id(6) })).not.toBeNull();
  });
});

describe("finance-flow-z42: Nachweise, Reichweite, eigene Buchungen, Schlusskosten (Befunde 6, 7, 13, 14)", () => {
  const ids = { project: id(1), items: { planung: id(2), rohbau: id(3) }, sources: { zuschuss: id(4), spenden: id(5), darlehen: id(6) }, loan: id(7) };
  const f1 = (get: Get) => { readCoverage(get, "F1 Deckung", ids, "2030-12-06", SOLL.coverage.F1, "F1"); readLiquidity(get, "F1 Liquidität", ids, "2030-12-06", SOLL.liquidity.F1, "F1"); };

  test("Stand F1 vergleicht Reichweite DOES_NOT_REACH, Vollständigkeit und Hinweise beider Seiten; 31.12. ebenso", () => {
    const checks = expectedChecks(f1);
    for (const side of ["expected", "secured"]) {
      expect(checks).toContainEqual({ schritt: "F1 Liquidität", feld: `${side} Reichweite`, soll: "DOES_NOT_REACH" });
      expect(checks).toContainEqual({ schritt: "F1 Liquidität", feld: `${side} vollständig`, soll: true });
    }
    expect(checks).toContainEqual({ schritt: "F1 Liquidität", feld: "Hinweise", soll: "keine" });
    expect(checks).toContainEqual({ schritt: "F1 Deckung", feld: "Hinweise", soll: "keine" });
    expect(checks).toContainEqual({ schritt: "F1 Deckung", feld: "planung.final_cost_cents", soll: 600_000 });
    const yearEnd = expectedChecks((get) => readYearEndLiquidity(get, "31.12.", ids));
    for (const side of ["expected", "secured"]) expect(yearEnd).toContainEqual({ schritt: "31.12.", feld: `${side} Reichweite`, soll: "DOES_NOT_REACH" });
    expect(yearEnd).toContainEqual({ schritt: "31.12.", feld: "secured Tief", soll: -3_262_193 });
  });

  test("ein gespeicherter Nachweis zählt nur vollständig, mit heutigem Sollwert und gleichem Datensatz", () => {
    const expected = expectedChecks(f1);
    const checks = expected.map((e) => ({ ...e, ist: e.soll, ok: true }));
    expect(proofProblem({ dataset: "a", checks }, expected, "a")).toBeNull();
    expect(proofProblem(undefined, expected, "a")).toBe("kein gespeicherter Nachweis");
    expect(proofProblem({ dataset: "b", checks }, expected, "a")).toContain("anderen Datensatzstand");
    // One single ok comparison is no proof of F1.
    expect(proofProblem({ dataset: "a", checks: checks.slice(0, 1) }, expected, "a")).toContain(`1 statt ${expected.length}`);
    expect(proofProblem({ dataset: "a", checks: checks.map((c, n) => (n === 3 ? { ...c, soll: 1 } : c)) }, expected, "a")).toContain("vom heutigen Sollwert ab");
    // The stored `ok` counts for nothing: the actual value is compared again (Gegenlesen 51b24773..1aba4c74, 6).
    expect(proofProblem({ dataset: "a", checks: checks.map((c, n) => (n === 3 ? { ...c, ist: 1, ok: true } : c)) }, expected, "a")).toContain("1 Abweichungen");
    expect(proofProblem({ dataset: "a", checks: checks.map((c, n) => (n === 3 ? { ...c, ist: null, ok: true } : c)) }, expected, "a")).toContain("1 Abweichungen");
  });

  test("Zins und Tilgung aus den Details der eigenen Buchungen; ungeklärt nur die offenen Bestandteile", () => {
    const booked = [{ no: 1, interest_cents: 15_500, principal_cents: 18_077, state: "BOOKED" }];
    const st = { rate_1: { interest_entry_id: id(1), principal_entry_id: id(2) } };
    const own = { plans: [id(4)], interest_entry_id: [id(5)], principal_entry_id: [id(6)] };
    const detail = (n: number, positionN: number, e: object) => redactFinanceValue({ entry: { id: id(n), budget_position_id: id(positionN), finance_plan_id: id(4), reversed_by_entry_id: null, ...e }, plan: { id: id(4) } }) as any;
    const details = new Map<string, any>([[id(1), detail(1, 5, { expense_cents: 15_400 })], [id(2), detail(2, 6, { expense_cents: 18_177 })]]);
    // The list says 155,00 € (plan), the booking 154,00 €: the comparison sees the booking.
    expect(bookedCents(booked, st, details, "interest_entry_id", own)).toBe(15_400);
    expect(bookedCents(booked, st, details, "principal_entry_id", own)).toBe(18_177);
    details.set(id(1), detail(1, 5, { expense_cents: 15_500, reversed_by_entry_id: id(9) }));
    expect(Number.isNaN(bookedCents(booked, st, details, "interest_entry_id", own))).toBe(true);
    expect(Number.isNaN(bookedCents(booked, {}, details, "interest_entry_id", own))).toBe(true);
    // An entry on another position or in another plan is no own booking.
    details.set(id(1), detail(1, 6, { expense_cents: 15_500 }));
    expect(Number.isNaN(bookedCents(booked, st, details, "interest_entry_id", own))).toBe(true);
    details.set(id(1), { entry: { id: id(1), budget_position_id: id(5), finance_plan_id: id(9), expense_cents: 15_500 } });
    expect(Number.isNaN(bookedCents(booked, st, details, "interest_entry_id", own))).toBe(true);
    expect(unclearCents([{ interest_cents: 15_000, principal_cents: 18_577, open_components: ["PRINCIPAL"] }, { interest_cents: 1, principal_cents: 2, open_components: ["INTEREST", "PRINCIPAL"] }])).toBe(18_580);
  });

  const dataset = loadDataset();
  test.skipIf(!dataset)("Schlusskosten aus den Schlussrechnungen: Rohbau 95.000 €, auch wenn 20.000 € offen sind", () => {
    expect(finalCosts(dataset)).toEqual({ planung: 600_000, rohbau: 9_500_000, innenausbau: 4_200_000, aussen: 760_000 });
    expect(SOLL.shell_year_end).toEqual({ final_cost_cents: 9_500_000, paid_cents: 7_500_000, rest_cents: 2_000_000 });
  });
});

// Gegenlesen 51b24773..1aba4c74 (codex, round 2): the answers as the connector really gives them.
describe("finance-flow-z42: Runde 2 — Listen- und Detailform der Buchungen (R2-1)", () => {
  test("die Buchungsliste nennt entry_id und position_id, aber weder Haushalt, Konto noch Storno", () => {
    const row = listed(19, 18);
    expect(row.entry_id).toBe(id(19));
    expect(row.position_id).toBe(id(18));
    for (const field of ["id", "finance_plan_id", "money_account_id", "reversed_by_entry_id"]) expect(row[field]).toBeUndefined();
    expect(entryIdOf(row)).toBe(id(19));
    expect(entryIdOf({ id: id(20) })).toBe(id(20));
  });

  test("Wiederaufnahme erkennt eigene Buchungen der Liste an entry_id, fremde ebenso", () => {
    const st = { plan_2030: id(4), take_over_first: { "rohbau:COST": id(18) }, items: { rohbau: id(12) }, entries: { E01: id(19) } };
    const snap = { ...empty(), plans: [{ id: id(4), year: 2030 }], planShown: { [id(4)]: { year: 2030, notes: RUN.notes } },
      positions: { [id(4)]: [position(18, 4, 12, "INVESTMENT_ITEM", "COST", 2030)] }, openItems: { [id(4)]: [] }, entries: { [id(18)]: [listed(19, 18)] } };
    expect(collisions(snap, st, RUN)).toEqual([]);
    expect(collisions({ ...snap, entries: { [id(18)]: [listed(19, 18), listed(23, 18)] } }, st, RUN)).toEqual(["Buchung auf einem Posten des Laufs ohne Kennung im state"]);
  });

  test("Raten zählen aus den Buchungsdetails der eigenen Zins- und Tilgungsposten", () => {
    const st = { plan_2014: id(4), plan_2015: id(5), take_over_first: { "darlehen:LOAN_INTEREST": id(6), "darlehen:LOAN_PRINCIPAL": id(7) }, take_over_next: { "darlehen:LOAN_INTEREST": id(8) } };
    expect(ownLoanPositions(st)).toEqual({ plans: [id(4), id(5)], interest_entry_id: [id(6), id(8)], principal_entry_id: [id(7)] });
  });
});

describe("finance-flow-z42: Runde 2 — gespeicherte Posten im eigenen Haushalt (R2-2)", () => {
  const ids = { items: { rohbau: id(12) }, sources: { darlehen: id(14) } };
  const stored = { "rohbau:COST": id(18), "darlehen:LOAN_INTEREST": id(19) };
  const rows = [position(18, 4, 12, "INVESTMENT_ITEM", "COST", 2030), position(19, 4, 14, "FUNDING_SOURCE", "LOAN_INTEREST", 2030)];
  const expect2030 = { plan: id(4), year: 2030, ...ids };
  test("jeder Posten mit Quelle, Funktion, Haushalt und Jahr", () => {
    expect(storedPositions(rows, stored, expect2030)).toEqual([]);
    expect(storedPositions([rows[0]], stored, expect2030)).toEqual(["Posten LOAN_INTEREST 2030: nicht genau einmal im Haushalt 2030 des Laufs"]);
    expect(storedPositions([rows[0], { ...rows[1], finance_plan_id: id(9) }], stored, expect2030)).toEqual(["Posten LOAN_INTEREST 2030: liegt in einem anderen Haushalt"]);
    expect(storedPositions([rows[0], position(19, 4, 13, "FUNDING_SOURCE", "LOAN_INTEREST", 2030)], stored, expect2030)).toEqual(["Posten LOAN_INTEREST 2030: hängt nicht an seiner Quelle bzw. seinem Posten des Vorhabens"]);
    expect(storedPositions([rows[0], position(19, 4, 14, "FUNDING_SOURCE", "LOAN_PRINCIPAL", 2030)], stored, expect2030)).toEqual(["Posten LOAN_INTEREST 2030: hat eine andere Funktion"]);
    expect(storedPositions([rows[0], position(19, 4, 14, "FUNDING_SOURCE", "LOAN_INTEREST", 2031)], stored, expect2030)).toEqual(["Posten LOAN_INTEREST 2030: gehört zu einem anderen Jahr"]);
  });
  test("die Jahre getrennt: ein Posten des zweiten Jahres im ersten Haushalt ist fremd", () => {
    const st = { plan_2030: id(4), plan_2031: id(5), items: ids.items, sources: ids.sources, take_over_first: { "rohbau:COST": id(18) }, take_over_next: { "rohbau:COST": id(20) } };
    const snap = { ...empty(), plans: [{ id: id(4), year: 2030 }, { id: id(5), year: 2031 }], planShown: { [id(4)]: { year: 2030, notes: RUN.notes }, [id(5)]: { year: 2031, notes: RUN.notes } },
      positions: { [id(4)]: [rows[0], position(20, 4, 12, "INVESTMENT_ITEM", "COST", 2031)], [id(5)]: [] }, openItems: { [id(4)]: [], [id(5)]: [] } };
    expect(collisions(snap, st, RUN)).toEqual([
      "Haushaltsposten im Haushalt 2030 ohne Kennung im state",
      "Posten COST 2031: nicht genau einmal im Haushalt 2031 des Laufs",
    ]);
  });
  test("eine Funktion außerhalb der bekannten Codes erscheint nicht im Text", () => {
    expect(storedPositions([], { "rohbau:Max Muster": id(18) }, expect2030)[0]).toBe("Posten [unbekannt] 2030: nicht genau einmal im Haushalt 2030 des Laufs");
  });
});

describe("finance-flow-z42: Runde 2 — Storno E07 nicht auf E06 (R2-3)", () => {
  // K21: E06 and E07 are two donations of 2.400 € on the same plan, position and account.
  const e = { id: id(1), finance_plan_id: id(2), budget_position_id: id(3), money_account_id: id(4), revenue_cents: 240_000, expense_cents: null, reversed_by_entry_id: null };
  const want = { id: id(1), plan: id(2), position: id(3), account: id(4), cents: 240_000, booking_date: "2030-03-20", description: "[Fluss Z4.2] E07" };
  test("vertauschte Kennungen fallen an Tag und Beschreibung auf", () => {
    expect(reversalProblem({ entry: { ...e, booking_date: "2030-03-20", description: "[Fluss Z4.2] E07" } }, want)).toBeNull();
    expect(reversalProblem({ entry: { ...e, booking_date: "2030-03-15", description: "[Fluss Z4.2] E07" } }, want)).toContain("Buchungstag");
    const swapped = reversalProblem({ entry: { ...e, booking_date: "2030-03-20", description: "[Fluss Z4.2] E06 Max Muster" } }, want)!;
    expect(swapped).toContain("Beschreibung");
    expect(swapped).not.toContain("Muster");
  });
});

describe("finance-flow-z42: Runde 2 — Bindung an DEV (R2-5)", () => {
  const who = { clubId: DEV, environment: "dev", gatewayBaseUrl: "https://apidev.comvenio.app", connectorUrl: "https://mcpdev.comvenio.app/cli" };
  test("die vollständige Adresse: Schema, Port und Pfad", () => {
    expect(devProblem({ ...who, gatewayBaseUrl: "https://apidev.comvenio.app/" })).toBeNull();
    expect(devProblem({ ...who, connectorUrl: "https://mcpdev.comvenio.app:443/cli" })).toBeNull();
    expect(devProblem({ ...who, gatewayBaseUrl: "http://apidev.comvenio.app" })).toContain("API-Basis");
    expect(devProblem({ ...who, gatewayBaseUrl: "https://apidev.comvenio.app:8443" })).toContain("API-Basis");
    expect(devProblem({ ...who, connectorUrl: "https://mcpdev.comvenio.app:8443/cli" })).toContain("Connector");
    expect(devProblem({ ...who, connectorUrl: "https://mcpdev.comvenio.app/mcp" })).toContain("Connector");
    expect(devProblem({ ...who, connectorUrl: "https://x@mcpdev.comvenio.app/cli" })).toContain("Connector");
  });
  test("jeder CLI-Aufruf trägt Gegenstelle und Verein für die Prüfung im sendenden Prozess", () => {
    expect(BOUND_ENV).toEqual({ COMVENIO_EXPECT_CONNECTOR: DEV_CONNECTOR_URL, COMVENIO_EXPECT_CLUB: DEV });
  });
  test("ein Vereinshaushalt, der nach dem Start angelegt wurde, stoppt die nächste Buchung", () => {
    const st = { plan_2030: id(4), plan_2031: id(5) };
    const plans = [{ id: id(4), year: 2030 }, { id: id(5), year: 2031 }];
    expect(foreignPlans(plans, st, RUN)).toEqual([]);
    expect(foreignPlans([...plans, { id: id(6), year: 2032, period_end: "2032-12-31" }], st, RUN)).toEqual(["Folgehaushalt 2032 nach dem zweiten Ersatzjahr (Kontoanfänge würden dort fortgeschrieben)"]);
    expect(foreignPlans([...plans, { id: id(7), year: 2032, department_id: id(8) }], st, RUN)).toEqual([]);
  });
});

describe("finance-flow-z42: Runde 2 — Nachweise neu gerechnet, Reihenfolge (R2-6)", () => {
  test("ok wird nie übernommen", () => {
    expect(holds({ soll: 5, ist: 5 })).toBe(true);
    expect(holds({ soll: 5, ist: 6 })).toBe(false);
    expect(holds({ soll: "keine", ist: null })).toBe(false);
    expect(holds({ soll: true, ist: "true" })).toBe(false);
  });
  test("ein Schreibschritt hinter einem schon überschrittenen Stichtag stoppt", () => {
    expect(orderProblem({}, 0)).toBeNull();
    expect(orderProblem({ rate_2: {} }, 0)).toContain("Stand F1");
    expect(orderProblem({ rate_2: {} }, 1)).toBeNull();
    expect(orderProblem({ rate_2: {}, take_over_next: {} }, 1)).toContain("Stand 31.12.");
    expect(orderProblem({ rate_2: {}, rest_due_rohbau_moved: true, take_over_next: {} }, 3)).toBeNull();
  });
});

describe("finance-flow-z42: Runde 2 — OP2 vor dem Löschen (R2-7)", () => {
  const item = { id: id(1), plan_id: id(2), kind: "OBLIGATION", label: "Rückforderung Zuschuss", amount_cents: 1_400_000, due_date: "2031-01-31", note: null };
  const bsd2 = { id: id(3), repayment_cents: 1_400_000, repayment_due: "2031-01-31", open_item_plan_id: id(2) };
  const want = { id: id(1), plan: id(2), decision: id(3), amount_cents: 1_400_000, due_date: "2031-01-31", label: "Rückforderung Zuschuss" };
  test("nur bei voller Übereinstimmung mit BSD2", () => {
    expect(op2Problem([item], [bsd2], want)).toBeNull();
    expect(op2Problem([], [bsd2], want)).toContain("nicht genau einmal");
    expect(op2Problem([item, { ...item, id: id(9) }], [bsd2], want)).toContain("nicht genau ein Posten");
    expect(op2Problem([{ ...item, plan_id: id(9) }], [bsd2], want)).toContain("anderen Haushalt");
    expect(op2Problem([{ ...item, kind: "RECEIVABLE" }], [bsd2], want)).toContain("Verbindlichkeit");
    expect(op2Problem([{ ...item, amount_cents: 1_000_000 }], [bsd2], want)).toContain("Betrag");
    expect(op2Problem([{ ...item, due_date: "2031-02-28" }], [bsd2], want)).toContain("Fälligkeit");
    expect(op2Problem([{ ...item, funding_case_decision_id: id(8) }], [bsd2], want)).toContain("anderen Bescheid");
    expect(op2Problem([{ ...item, funding_case_decision_id: id(3) }], [bsd2], want)).toBeNull();
    expect(op2Problem([item], [], want)).toContain("BSD2 steht nicht");
    expect(op2Problem([item], [{ ...bsd2, repayment_cents: 1 }], want)).toContain("andere Rückforderung");
    // BSD2 without a live item in the plan: the item there is not the item of BSD2.
    expect(op2Problem([item], [{ ...bsd2, open_item_plan_id: null }], want)).toContain("keinen lebenden offenen Posten");
  });
  test("beim Anlegen zählt nur der eine neue Posten mit der Rückforderung", () => {
    const repayment = { amount_cents: 1_400_000, due_date: "2031-01-31", label: "Rückforderung Zuschuss" };
    const other = { ...item, id: id(5), label: "Sonstiges" };
    expect(createdOpenItem([other], [other, item], repayment)).toBe(id(1));
    expect(createdOpenItem([], [other, item], repayment)).toBeNull();
    expect(createdOpenItem([], [{ ...item, amount_cents: 1 }], repayment)).toBeNull();
    expect(createdOpenItem([item], [item], repayment)).toBeNull();
  });
});

describe("finance-flow-z42: Runde 2 — nur Vergleichsergebnisse und bekannte Codes (R2-12)", () => {
  test("Freitext erscheint nie als Istwert", () => {
    for (const text of ["Müller", "MEIER", "Max Muster", "Rückforderung Zuschuss", "Kosten,Müller"]) expect(shownValue(text)).toBe("[Text]");
    expect(shownValue("NICHT_MACHBAR")).toBe("NICHT_MACHBAR");
    expect(shownValue("REPAYMENT_OPEN_ITEM_DIFFERS,CAPITAL_UNCONFIRMED")).toBe("REPAYMENT_OPEN_ITEM_DIFFERS,CAPITAL_UNCONFIRMED");
    expect(shownValue("keine")).toBe("keine");
    expect(shownValue("2030-12-06")).toBe("2030-12-06");
    expect(shownValue(12)).toBe(12);
    expect(shownValue({ title: "Max" })).toBe("[object]");
    expect(codeOf("Max", new Set(["COST"]))).toBe("[unbekannt]");
  });
  test("jeder erwartete Text ist ein Tag oder ein bekannter Code — gleich bleibt gleich", () => {
    const ids = { project: id(1), items: { planung: id(2), rohbau: id(3) }, sources: { zuschuss: id(4), spenden: id(5), darlehen: id(6) }, loan: id(7) };
    const checks = [
      ...expectedChecks((get) => { readCoverage(get, "F1", ids, "2030-12-06", SOLL.coverage.F1, "F1"); readLiquidity(get, "F1", ids, "2030-12-06", SOLL.liquidity.F1, "F1"); }),
      ...expectedChecks((get) => readYearEndLiquidity(get, "31.12.", ids)),
    ];
    for (const c of checks) if (typeof c.soll === "string") expect(/^\d{4}-\d{2}-\d{2}$/.test(c.soll) || c.soll.split(",").every((code) => KNOWN_CODES.has(code)), `${c.feld}: ${c.soll}`).toBe(true);
    expect(KNOWN_CODES.has(SOLL.op2.kind)).toBe(true);
  });
});
