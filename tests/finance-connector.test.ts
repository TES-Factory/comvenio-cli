import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { cac } from "cac";

import { assertAuditOptions, auditTextOptions } from "../src/commands/finance-audit.ts";
import { registerFinanceCommands, type FinanceCommandOpts } from "../src/commands/finance.ts";
import { assertClubWideOptions, callFinance, CLUB_WIDE_OPERATIONS, checkClubChoice, FINANCE_AREAS, findConfirmation, mapClassic, needsFinanceUnlock, runClassic, runHub } from "../src/commands/finance-connector.ts";
import type { CliConnectorClient } from "../src/mcp/client.ts";
import { HUB_ACTION_DEFINITIONS } from "../apps/mcp-server/src/tools/finance/index.ts";

// `comvenio finance` über die OAuth-Anmeldung: die klassischen Befehle auf
// die Connector-Aktionen, der Verein nie in der Eingabe, kritische Schritte
// bestätigt der Befehl selbst.

describe("finance über OAuth: Zuordnung", () => {
  test("entry-create bucht über den Hub, mit Geldkonto und Eigenbeleg-Begründung", () => {
    const call = mapClassic("entry-create", "22222222-2222-4222-8222-222222222222", {
      description: "Getränke Sommerfest", expense: "4550", date: "2026-07-01",
      account: "99999999-9999-4999-8999-999999999999", receiptReason: "Kassenbon verloren, Betrag laut Liste",
    });
    expect(call.actionId).toBe("cai.finance.25.entry_correction");
    expect(call.input).toEqual({
      operation: "entry_create",
      position_id: "22222222-2222-4222-8222-222222222222",
      data: {
        description: "Getränke Sommerfest", expense_cents: 4550, booking_date: "2026-07-01",
        money_account_id: "99999999-9999-4999-8999-999999999999", receipt_exemption_reason: "Kassenbon verloren, Betrag laut Liste",
      },
    });
    expect(call.write).toBe(true);
  });

  test("keine Eingabe trägt den Verein — er kommt aus dem OAuth-Grant", () => {
    for (const [action, id] of [["plan-list", undefined], ["plan-show", undefined], ["summary", undefined], ["position-show", "x"], ["entry-show", "x"]] as const) {
      const call = mapClassic(action, id, { year: "2026" });
      expect(JSON.stringify(call.input)).not.toContain("club_id");
    }
  });

  test("eine Buchung braucht genau eine Richtung", () => {
    expect(() => mapClassic("entry-create", "p", { description: "x", date: "2026-01-01" })).toThrow(/Genau eines/);
  });

  test("plan-reopen nennt den Weg statt still zu scheitern", () => {
    expect(() => mapClassic("plan-reopen", undefined, { year: "2026", reason: "Nachtrag" })).toThrow(/Plattformrolle/);
  });

  test("unbekannte Aktion verweist auf finance run", () => {
    expect(() => mapClassic("kassenbuch", undefined, {})).toThrow(/finance run/);
    expect(Object.keys(FINANCE_AREAS)).toContain("audit-export");
  });

  test("steuerprofil v1 § 7: tax-profile and tax-values are areas of finance run", () => {
    expect(FINANCE_AREAS["tax-profile"]).toBe("cai.finance.42.tax_profile");
    expect(FINANCE_AREAS["tax-values"]).toBe("cai.finance.43.tax_values");
  });

  test("steuerprofil v2.5 § H.2: payment-date-probe is an area of finance run", () => {
    expect(FINANCE_AREAS["payment-date-probe"]).toBe("cai.finance.45.payment_date_probe");
    // The probe reads amounts of the club: the device key opens the finance data first.
    expect(needsFinanceUnlock("cai.finance.45.payment_date_probe")).toBe(true);
  });

  test("steuerprofil v1 § 2: the tax values are law, not club finances — no device-key unlock (finding 6)", () => {
    expect(needsFinanceUnlock("cai.finance.43.tax_values")).toBe(false);
    expect(needsFinanceUnlock("cai.finance.42.tax_profile")).toBe(true);
    expect(needsFinanceUnlock("cai.finance.25.entry_correction")).toBe(true);
    expect(needsFinanceUnlock("cai.event.01.list")).toBe(false);
  });
});

describe("finance über OAuth: Vereinswahl", () => {
  const grant = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";

  test("--club eines anderen Vereins scheitert, statt still den Verein der Anmeldung zu lesen", () => {
    expect(() => checkClubChoice("9ea9d95a-0c79-4efb-b873-696fc07cfd96", grant)).toThrow(/wirkt unter der OAuth-Anmeldung nicht/);
  });

  test("ohne bekannten Verein der Anmeldung zählt --club nie als bestätigt", () => {
    expect(() => checkClubChoice(grant, undefined)).toThrow(/unbekannt/);
  });

  test("ohne --club oder mit dem Verein der Anmeldung läuft der Befehl", () => {
    expect(() => checkClubChoice(undefined, grant)).not.toThrow();
    expect(() => checkClubChoice(grant, grant)).not.toThrow();
  });
});

describe("finance über OAuth: Bestätigung", () => {
  test("findet preview_id und confirmation_token im Widget", () => {
    const widget = { confirmation: { confirm_action: { input: { preview_id: "p-1", confirmation_token: "t".repeat(43), idempotency_key: "k" } } } };
    expect(findConfirmation(widget)).toEqual({ preview_id: "p-1", confirmation_token: "t".repeat(43) });
    expect(findConfirmation({ status: "completed", result: {} })).toBeNull();
  });

  test("ein kritischer Schritt wird mit demselben Idempotenz-Schlüssel bestätigt", async () => {
    const calls: Array<{ kind: string; key?: string }> = [];
    const client = {
      async callAction(input: { idempotency_key?: string }) {
        calls.push({ kind: "call", key: input.idempotency_key });
        return { widget: { preview_id: "p-1", confirmation_token: "t".repeat(43) } };
      },
      async confirm(input: { idempotency_key: string }) {
        calls.push({ kind: "confirm", key: input.idempotency_key });
        return { status: "completed" };
      },
    } as unknown as CliConnectorClient;
    const result = await callFinance(client, "cai.finance.22.plan_lifecycle", { operation: "close", plan_id: "x" }, { write: true });
    expect(result).toEqual({ status: "completed" });
    expect(calls.map((call) => call.kind)).toEqual(["call", "confirm"]);
    expect(calls[0]?.key).toBe(calls[1]?.key!);
  });

  test("ein mitgegebener Schlüssel gilt für Aufruf und Bestätigung — ein Wiederholungslauf wirkt nicht doppelt", async () => {
    const keys: Array<string | undefined> = [];
    const client = {
      async callAction(input: { idempotency_key?: string }) {
        keys.push(input.idempotency_key);
        return { widget: { preview_id: "p-1", confirmation_token: "t".repeat(43) } };
      },
      async confirm(input: { idempotency_key: string }) {
        keys.push(input.idempotency_key);
        return { status: "completed" };
      },
    } as unknown as CliConnectorClient;
    const key = "5f0c1a2b-3c4d-5e6f-8a9b-0c1d2e3f4a5b";
    await callFinance(client, "cai.finance.24.money_account", { operation: "transfer_create" }, { write: true, key });
    expect(keys).toEqual([key, key]);
    // Reads never carry one.
    await callFinance(client, "cai.finance.24.money_account", { operation: "list" }, { write: false, key });
    expect(keys[2]).toBeUndefined();
  });

  test("das Token aus _meta (comvenio/confirmation) wird zur Bestätigung benutzt", async () => {
    // Shape of the PROD answer on 2026-09-23: the widget itself carries no token.
    const calls: string[] = [];
    const client = {
      async callAction() {
        calls.push("call");
        return { widget: "confirmation", data: { preview: { preview_id: "p-1" } }, confirmation: { preview_id: "p-1", confirmation_token: "t".repeat(43), idempotency_key: "k" } };
      },
      async confirm(input: { preview_id: string; confirmation_token: string }) {
        calls.push(`confirm ${input.preview_id}`);
        return { status: "completed" };
      },
    } as unknown as CliConnectorClient;
    expect(await callFinance(client, "cai.finance.22.plan_lifecycle", { operation: "close" }, { write: true })).toEqual({ status: "completed" });
    expect(calls).toEqual(["call", "confirm p-1"]);
  });

  test("ein Bestätigungs-Widget ohne Token gilt nie als erledigt", async () => {
    const client = {
      async callAction() { return { widget: "confirmation", data: { preview: { preview_id: "p-1" } } }; },
      async confirm() { throw new Error("darf nicht bestätigt werden"); },
    } as unknown as CliConnectorClient;
    await expect(callFinance(client, "cai.finance.22.plan_lifecycle", { operation: "close" }, { write: true })).rejects.toThrow(/Bestätigungs-Token/);
  });

  test("a reversal whose preview names no effects is left to a person (finanz-fluss v1.6 § 2.10 no. 1)", async () => {
    for (const [effects, stops] of [[undefined, true], [[{ type: "reversal_closed_periods", closed_plan_ids: [] }], false], [[{ closed_plan_ids: ["p"] }], true]] as const) {
      let confirmed = false;
      const client = {
        async callAction() { return { widget: "confirmation", confirmation: { preview_id: "p-1", confirmation_token: "t".repeat(43) }, ...(effects ? { preview_effects: effects } : {}) }; },
        async confirm() { confirmed = true; return { status: "completed" }; },
      } as unknown as CliConnectorClient;
      const result = await callFinance(client, "cai.finance.25.entry_correction", { operation: "reverse", entry_id: "e" }, { write: true });
      expect(confirmed).toBe(!stops);
      expect(result.confirmation_required ?? false).toBe(stops);
    }
  });

  test("--no-confirm hält vor der Bestätigung an", async () => {
    const client = {
      async callAction() { return { widget: { preview_id: "p-1", confirmation_token: "t".repeat(43) } }; },
      async confirm() { throw new Error("darf nicht bestätigt werden"); },
    } as unknown as CliConnectorClient;
    const result = await callFinance(client, "cai.finance.22.plan_lifecycle", { operation: "close" }, { write: true, confirm: false });
    expect(result.confirmation_required).toBe(true);
  });
});

describe("Beleg-Eingang über das CLI (belegerfassung-01/-03)", () => {
  const scan = "33333333-3333-4333-8333-333333333333";
  test("liste, anzeigen und Kandidaten lesen über finance_views", () => {
    expect(mapClassic("beleg-liste", undefined, { status: "all" })).toEqual({
      actionId: "cai.finance.31.finance_views", input: { operation: "receipt_inbox", status: "all" }, write: false });
    expect(mapClassic("beleg-kandidaten", scan, {}).input).toEqual({ operation: "receipt_candidates", scan_id: scan });
  });

  test("buchen verlangt Posten, Datum und genau einen Betrag", () => {
    const call = mapClassic("beleg-buchen", scan, {
      position: "22222222-2222-4222-8222-222222222222", expense: "45900", date: "2026-07-01",
      account: "99999999-9999-4999-8999-999999999999", description: "Getränke Maifest",
    });
    expect(call).toEqual({ actionId: "cai.finance.25.entry_correction", write: true, input: {
      operation: "receipt_book", scan_id: scan, data: {
        position_id: "22222222-2222-4222-8222-222222222222", money_account_id: "99999999-9999-4999-8999-999999999999",
        booking_date: "2026-07-01", amount_cents: 45900, direction: "EXPENSE", description: "Getränke Maifest" } } });
    expect(() => mapClassic("beleg-buchen", scan, { date: "2026-07-01", expense: "1" })).toThrow("--position");
    expect(() => mapClassic("beleg-buchen", scan, { position: "p", date: "2026-07-01", expense: "1", revenue: "1" })).toThrow("Genau eines");
    expect(mapClassic("beleg-buchen", scan, { position: "p", date: "2026-07-01", revenue: "500" }).input.data).toMatchObject({ direction: "REVENUE", amount_cents: 500 });
  });

  test("Beleg zum Event: setzen, entfernen, auf den Event-Posten buchen (belegerfassung-10)", () => {
    expect(mapClassic("beleg-event", scan, { event: "e1" })).toEqual({ actionId: "cai.finance.25.entry_correction", write: true,
      input: { operation: "receipt_event_set", scan_id: scan, data: { event_id: "e1" } } });
    expect(mapClassic("beleg-event", scan, { none: true }).input.data).toEqual({ event_id: null });
    expect(() => mapClassic("beleg-event", scan, {})).toThrow("Genau eines");
    expect(() => mapClassic("beleg-event", scan, { event: "e1", none: true })).toThrow("Genau eines");
    const call = mapClassic("beleg-buchen", scan, { eventPosten: true, expense: "45900", date: "2026-07-05" });
    expect(call.input.data).toEqual({ create_event_position: true, booking_date: "2026-07-05", amount_cents: 45900, direction: "EXPENSE" });
    expect(() => mapClassic("beleg-buchen", scan, { eventPosten: true, position: "p", expense: "1", date: "2026-07-05" })).toThrow("Genau eines");
  });

  test("anhängen braucht die Buchung, ablehnen trägt den Grund", () => {
    expect(() => mapClassic("beleg-anhaengen", scan, {})).toThrow("--entry");
    expect(mapClassic("beleg-anhaengen", scan, { entry: "e" }).input).toEqual({ operation: "receipt_attach", scan_id: scan, data: { entry_id: "e" } });
    expect(mapClassic("beleg-ablehnen", scan, { reason: "doppelt" }).input).toEqual({ operation: "receipt_reject", scan_id: scan, data: { reason: "doppelt" } });
  });
});

// Third reading 2e8a3185, finding 2: the registered command refuses --department before it
// reads the sign-in or asks the key store anything.
describe("comvenio finance run tax-profile --department", () => {
  test("is refused before the sign-in, the key status or an unlock is touched", async () => {
    const { cac } = await import("cac");
    const { registerFinanceCommands } = await import("../src/commands/finance.ts");
    for (const operation of ["list", "show", "set", "recalculate"]) {
      const cli = cac("comvenio");
      registerFinanceCommands(cli);
      cli.parse(["bun", "comvenio", "finance", "run", "tax-profile", operation, "--department", "22222222-2222-4222-8222-222222222222", "--input", '{"year": 2026}'], { run: false });
      await expect(Promise.resolve().then(() => cli.runMatchedCommand())).rejects.toThrow("--department ist hier nicht zulässig");
    }
  });
});

// Gegenlesen eb0c91a9, finding 2: --idempotency-key only where a write takes it, refused
// before the sign-in elsewhere.
describe("comvenio finance --idempotency-key where nothing takes it", () => {
  const key = "77777777-7777-4777-8777-777777777777";
  test("pair, unpair, key-status, belege and pruefung without --kennzeichnen refuse it", async () => {
    const { cac } = await import("cac");
    const { registerFinanceCommands } = await import("../src/commands/finance.ts");
    for (const args of [["pair"], ["unpair"], ["key-status"], ["belege"], ["pruefung", "--year", "2025"]]) {
      const cli = cac("comvenio");
      registerFinanceCommands(cli);
      cli.parse(["bun", "comvenio", "finance", ...args, "--idempotency-key", key], { run: false });
      await expect(Promise.resolve().then(() => cli.runMatchedCommand())).rejects.toThrow("--idempotency-key gilt nicht");
    }
  });

  test("the check lets the commands through that take it", async () => {
    const { assertKeyOptionTaken } = await import("../src/commands/finance-connector.ts");
    expect(() => assertKeyOptionTaken("pruefung", { idempotencyKey: key, kennzeichnen: true })).not.toThrow();
    expect(() => assertKeyOptionTaken("run", { idempotencyKey: key })).not.toThrow();
    expect(() => assertKeyOptionTaken("entry-create", { idempotencyKey: key })).not.toThrow();
    // The receipt short commands keep taking it (Gegenlesen 15a7280d, 1).
    expect(() => assertKeyOptionTaken("beleg-liste", { idempotencyKey: key })).not.toThrow();
    expect(() => assertKeyOptionTaken("beleg-buchen", { idempotencyKey: key })).not.toThrow();
    expect(() => assertKeyOptionTaken("pair", {})).not.toThrow();
  });
});

// Second reading 6086287a, findings 3 and 6: the tax profile through `finance run`.
describe("finance run tax-profile: Bestätigung und Abteilung", () => {
  const token = "t".repeat(43);
  function recorder() {
    const calls: string[] = [];
    const client = {
      async callAction(input: { action_id: string; input: { operation: string } }) {
        calls.push(`call ${input.input.operation}`);
        return { widget: "confirmation", data: { preview: { preview_id: "p-1", safe_summary: "USt neu berechnen für 2026." } }, confirmation: { preview_id: "p-1", confirmation_token: token, idempotency_key: "k" } };
      },
      async confirm() { calls.push("confirm"); return { status: "completed" }; },
    } as unknown as CliConnectorClient;
    return { calls, client };
  }

  test("recalculate confirms nothing by itself: it ends with the preview and the confirm command", async () => {
    const { calls, client } = recorder();
    const result = await runHub(client, "tax-profile", "recalculate", { input: '{"year": 2026}' });
    expect(calls).toEqual(["call recalculate"]);
    expect(result.confirmation_required).toBe(true);
    expect(result.data).toMatchObject({ preview: { safe_summary: "USt neu berechnen für 2026." } });
    expect(String(result.next_step)).toMatch(/^comvenio action confirm --preview-id p-1 --confirmation-token=t{43} --idempotency-key [0-9a-f-]{36}$/u);
  });

  test("a receipt that pays a member's claim ends with the preview, on both ways; a receipt of the club does not", async () => {
    const attach = '{"scan_id": "s", "data": {"entry_id": "e"}}';
    // null: a server that sends no effects leaves open which receipt it is, so a person confirms.
    for (const pays of [true, false, null]) {
      for (const run of [
        (client: CliConnectorClient) => runHub(client, "entry", "receipt_attach", { input: attach }),
        (client: CliConnectorClient) => runClassic(client, "beleg-anhaengen", "s", { entry: "e" }),
      ]) {
        const calls: string[] = [];
        const client = {
          async callAction() {
            calls.push("call");
            return {
              widget: "confirmation", data: { preview: { preview_id: "p-1", safe_summary: "Beleg der Auslage …" } }, confirmation: { preview_id: "p-1", confirmation_token: "t".repeat(43), idempotency_key: "k" },
              ...(pays === null ? {} : { preview_effects: [{ type: "receipt_attach" }, ...(pays ? [{ type: "claim_payment", open_after_cents: 0 }] : [])] }),
            };
          },
          async confirm() { calls.push("confirm"); return { status: "completed" }; },
        } as unknown as CliConnectorClient;
        const result = await run(client);
        expect(calls).toEqual(pays === false ? ["call", "confirm"] : ["call"]);
        if (pays === false) continue;
        expect(result.confirmation_required).toBe(true);
        expect(String(result.next_step)).toMatch(/^comvenio action confirm --preview-id p-1 --confirmation-token=t{43} --idempotency-key [0-9a-f-]{36}$/u);
      }
    }
  });

  test("finanz-fluss v1.2: moving a project link or an entry ends with the preview", async () => {
    for (const operation of ["flow_link_set", "flow_link_remove", "entry_reassign"]) {
      const { calls, client } = recorder();
      const result = await runHub(client, "entry", operation, { input: '{"position_id": "x"}' });
      expect(calls).toEqual([`call ${operation}`]);
      expect(result.confirmation_required).toBe(true);
    }
  });

  test("expense claims: approval and payout end with the preview", async () => {
    for (const operation of ["receipt_approve_claim", "expense_claim_settle"]) {
      const { calls, client } = recorder();
      const result = await runHub(client, "entry", operation, { input: '{"scan_id": "x"}' });
      expect(calls, operation).toEqual([`call ${operation}`]);
      expect(result.confirmation_required, operation).toBe(true);
    }
  });

  test("finanz-fluss v1.3: funding case, decision and instalment booking end with the preview", async () => {
    for (const operation of ["funding_case_create", "funding_case_update", "decision_create", "instalment_book"]) {
      const { calls, client } = recorder();
      const result = await runHub(client, "investment-funding", operation, { input: '{"case_id": "x"}' });
      expect(calls, operation).toEqual([`call ${operation}`]);
      expect(result.confirmation_required, operation).toBe(true);
    }
  });

  test("other critical steps keep confirming themselves", async () => {
    const { calls, client } = recorder();
    await runHub(client, "plan-lifecycle", "close", { input: '{"plan_id": "x"}' });
    expect(calls).toEqual(["call close", "confirm"]);
  });

  test("--department is refused for every operation of the tax profile, before any call", async () => {
    for (const operation of ["list", "show", "set", "recalculate"]) {
      const { calls, client } = recorder();
      await expect(runHub(client, "tax-profile", operation, { input: '{"year": 2026}', department: "22222222-2222-4222-8222-222222222222" }))
        .rejects.toThrow("--department");
      expect(calls).toEqual([]);
    }
  });
});

// finanz-fluss v1.2: flow and flow_versions read — no key, no confirmation.
describe("finance run flow", () => {
  test("flow and flow_versions are reads", async () => {
    const calls: Array<{ action_id: string; input: Record<string, unknown>; idempotency_key?: string }> = [];
    const client = {
      async callAction(input: { action_id: string; input: Record<string, unknown>; idempotency_key?: string }) { calls.push(input); return { status: "completed", result: {} }; },
      async confirm() { throw new Error("no confirmation expected"); },
    } as never;
    await runHub(client, "investment-plan", "flow", { input: '{"investment_plan_id": "p"}' });
    await runHub(client, "entry", "flow_versions", { input: '{"position_id": "x", "object_type": "FLOW_LINK"}' });
    expect(calls.map((c) => [c.action_id, c.input.operation, c.idempotency_key])).toEqual([
      ["cai.finance.32.investment_plan", "flow", undefined],
      ["cai.finance.25.entry_correction", "flow_versions", undefined],
    ]);
  });

  test("finanz-fluss v1.3: coverage, liquidity, instalments, schedule, case, decisions and versions are reads", async () => {
    const calls: Array<{ action_id: string; input: Record<string, unknown>; idempotency_key?: string }> = [];
    const client = {
      async callAction(input: { action_id: string; input: Record<string, unknown>; idempotency_key?: string }) { calls.push(input); return { status: "completed", result: {} }; },
      async confirm() { throw new Error("no confirmation expected"); },
    } as never;
    const reads: Array<[string, string]> = [
      ["investment-plan", "coverage"], ["investment-plan", "liquidity"], ["investment-plan", "loan_instalments"], ["investment-plan", "project_versions"],
      ["investment-funding", "loan_schedule"], ["investment-funding", "funding_case_show"], ["investment-funding", "decisions"],
    ];
    for (const [area, op] of reads) await runHub(client, area, op, { input: "{}" });
    expect(calls.every((c) => c.idempotency_key === undefined)).toBe(true);
    expect(calls.map((c) => c.input.operation)).toEqual(reads.map(([, op]) => op));
  });
});

// steuerprofil v2.5 § H.2: comvenio finance run payment-date-probe report --input '{"only_changed": true, "limit": 200}'.
describe("finance run payment-date-probe", () => {
  function recorder() {
    const calls: Array<{ action_id: string; input: Record<string, unknown>; idempotency_key?: string }> = [];
    const client = {
      async callAction(input: { action_id: string; input: Record<string, unknown>; idempotency_key?: string }) {
        calls.push(input);
        return { status: "completed", result: { sums: { pairs: 0 } } };
      },
      async confirm() { throw new Error("no confirmation expected"); },
    } as unknown as CliConnectorClient;
    return { calls, client };
  }

  test("report reads: the input of the contract, operation report, no idempotency key, no confirmation", async () => {
    const { calls, client } = recorder();
    await runHub(client, "payment-date-probe", "report", { input: '{"only_changed": true, "limit": 200}' });
    expect(calls).toEqual([{ action_id: "cai.finance.45.payment_date_probe", input: { only_changed: true, limit: 200, operation: "report" } }]);
  });

  test("--department is refused before any call — the probe belongs to the whole club", async () => {
    const { calls, client } = recorder();
    await expect(runHub(client, "payment-date-probe", "report", { input: "{}", department: "22222222-2222-4222-8222-222222222222" }))
      .rejects.toThrow("--department");
    expect(() => assertClubWideOptions("payment-date-probe", { department: "22222222-2222-4222-8222-222222222222" })).toThrow("ganzen Verein");
    expect(calls).toEqual([]);
  });
});

// finanz-fluss v1.3 B10 (Gegenlesen 704caf8d..51b24773, 10): the Z4.2 operations are club-wide in
// mixed areas. --department would be dropped by the hub and the whole club read instead.
describe("finance run: vereinsweite Operationen lehnen --department ab", () => {
  const department = "22222222-2222-4222-8222-222222222222";
  function recorder() {
    const calls: unknown[] = [];
    const client = {
      async callAction(input: unknown) { calls.push(input); return { status: "completed", result: {} }; },
      async confirm() { calls.push("confirm"); return { status: "completed" }; },
    } as unknown as CliConnectorClient;
    return { calls, client };
  }
  test("jede vereinsweite Operation vor dem Aufruf, mit dem Satz der vereinsweiten Bereiche", async () => {
    for (const entry of CLUB_WIDE_OPERATIONS) {
      const [area, operation] = entry.split(":") as [string, string];
      const { calls, client } = recorder();
      await expect(runHub(client, area, operation, { input: "{}", department }), entry).rejects.toThrow(`finance run ${area} ${operation} gilt für den ganzen Verein — --department ist hier nicht zulässig.`);
      expect(() => assertClubWideOptions(area, { department }, operation), entry).toThrow("ganzen Verein");
      expect(calls, entry).toEqual([]);
    }
  });

  test("die Liste deckt genau die vereinsweiten Operationen des Hubs in gemischten Bereichen", () => {
    const fromHub = new Set<string>();
    for (const [area, actionId] of Object.entries(FINANCE_AREAS)) {
      const operations = Object.values(HUB_ACTION_DEFINITIONS[actionId]?.operations ?? {});
      const clubWide = operations.filter((op) => op.permission_policy.department_scope === "forbidden");
      if (clubWide.length > 0 && clubWide.length < operations.length) for (const op of clubWide) fromHub.add(`${area}:${op.operation}`);
    }
    expect([...CLUB_WIDE_OPERATIONS].sort()).toEqual([...fromHub].filter((entry) => /^(?:investment-|entry:)/u.test(entry)).sort());
  });

  test("andere Operationen derselben Bereiche nehmen --department weiter an", () => {
    expect(() => assertClubWideOptions("investment-plan", { department }, "show")).not.toThrow();
    expect(() => assertClubWideOptions("investment-funding", { department }, "list")).not.toThrow();
  });

  // Gegenlesen 51b24773..1aba4c74, 11: complete with data.final_cost_cents is the second way to the final costs.
  test("complete mit data.final_cost_cents vor dem Aufruf abgelehnt, ohne Schlusskosten weiter zulässig", async () => {
    const withCost = JSON.stringify({ investment_plan_id: department, item_id: department, data: { completed_on: "2026-12-20", final_cost_cents: 9_500_000 } });
    const { calls, client } = recorder();
    await expect(runHub(client, "investment-item", "complete", { input: withCost, department })).rejects.toThrow("setzt Schlusskosten für den ganzen Verein — --department ist hier nicht zulässig.");
    expect(calls).toEqual([]);
    const without = recorder();
    await runHub(without.client, "investment-item", "complete", { input: JSON.stringify({ investment_plan_id: department, item_id: department, data: { completed_on: "2026-12-20" } }), department });
    expect(without.calls).toHaveLength(1);
    const zero = recorder();
    await expect(runHub(zero.client, "investment-item", "complete", { input: JSON.stringify({ data: { final_cost_cents: 0 } }), department })).rejects.toThrow("Schlusskosten");
    expect(zero.calls).toEqual([]);
  });
});

// Gegenlesen 40b835dd, finding 1: the short commands took --idempotency-key but made a new key on
// every call, so a manual retry of `finance entry-create` booked twice.
describe("finance-Kurzbefehle mit festem Schlüssel", () => {
  const position = "22222222-2222-4222-8222-222222222222";
  const opts = { description: "Hallenmiete", expense: "12000", date: "2026-03-01" };
  function recording() {
    const keys: Array<string | undefined> = [];
    const client = {
      async callAction(input: { idempotency_key?: string }) {
        keys.push(input.idempotency_key);
        return { status: "completed" };
      },
      async confirm() { throw new Error("no confirmation expected"); },
    } as unknown as CliConnectorClient;
    return { keys, client };
  }

  test("entry-create reicht --idempotency-key bei jedem Aufruf unverändert weiter", async () => {
    const { keys, client } = recording();
    const key = "5f0c1a2b-3c4d-5e6f-8a9b-0c1d2e3f4a5b";
    await runClassic(client, "entry-create", position, { ...opts, idempotencyKey: key });
    await runClassic(client, "entry-create", position, { ...opts, idempotencyKey: key });
    expect(keys).toEqual([key, key]);
  });

  test("ohne --idempotency-key bekommt jeder Schreibaufruf einen eigenen Schlüssel", async () => {
    const { keys, client } = recording();
    await runClassic(client, "entry-create", position, opts);
    await runClassic(client, "entry-create", position, opts);
    expect(keys[0]).toBeString();
    expect(keys[0]).not.toBe(keys[1]);
  });

  test("ein Schlüssel, der keine UUID ist, wird vor jedem Aufruf abgelehnt", async () => {
    const { keys, client } = recording();
    await expect(runClassic(client, "entry-create", position, { ...opts, idempotencyKey: "nochmal" })).rejects.toThrow(/UUID/);
    expect(keys).toEqual([]);
  });

  test("Lesen trägt nie einen Schlüssel, auch wenn einer angegeben ist", async () => {
    const { keys, client } = recording();
    await runClassic(client, "plan-show", undefined, { year: "2026", idempotencyKey: "5f0c1a2b-3c4d-5e6f-8a9b-0c1d2e3f4a5b" });
    expect(keys).toEqual([undefined]);
  });
});

// finance-payment-notes-cli v1 § 4.3 and § 7: `finance run` confirms no critical step of the payment
// day and the payment groups by itself, nor the manual resolution of a cash shortfall case — it
// ends with the preview and the confirm command; nothing is written before the person confirms.
describe("finance run payment-date and document-group: explicit confirmation", () => {
  const token = "t".repeat(43);
  function recorder() {
    const calls: Array<{ action_id: string; input: Record<string, unknown>; idempotency_key?: string }> = [];
    let confirmed = 0;
    const client = {
      async callAction(input: { action_id: string; input: Record<string, unknown>; idempotency_key?: string }) {
        calls.push(input);
        if (input.input.operation === "show" || input.input.operation === "remove") return { status: "completed", result: {} };
        return { widget: "confirmation", data: { preview: { preview_id: "p-1", safe_summary: "Vorschau" } }, confirmation: { preview_id: "p-1", confirmation_token: token, idempotency_key: "k" } };
      },
      async confirm() { confirmed++; return { status: "completed" }; },
    } as unknown as CliConnectorClient;
    return { calls, client, confirmed: () => confirmed };
  }
  const CRITICAL: [string, string, string][] = [
    ["payment-date", "set", '{"entry_id": "e", "payment_date": "2027-01-05"}'],
    ["payment-date", "note", '{"entry_id": "e", "payment_date": "2027-01-05", "reason": "Kontoauszug"}'],
    ...["create", "add", "replace", "dissolve", "approve", "reverse", "note"].map((op) => ["document-group", op, '{"group_id": "g"}'] as [string, string, string]),
    ["money-account", "shortfall_resolve", '{"case_id": "c", "data": {}}'],
    ["money-account", "opening_correction", '{"plan_id": "p", "account_id": "a", "data": {}}'],
  ];

  test("the areas name the two actions", () => {
    expect(FINANCE_AREAS["payment-date"]).toBe("cai.finance.46.payment_date");
    expect(FINANCE_AREAS["document-group"]).toBe("cai.finance.47.document_group");
    expect(needsFinanceUnlock("cai.finance.46.payment_date")).toBe(true);
    expect(needsFinanceUnlock("cai.finance.47.document_group")).toBe(true);
  });

  test("every critical step ends with the preview and the confirm command, never with a confirmation", async () => {
    for (const [area, operation, input] of CRITICAL) {
      const { calls, client, confirmed } = recorder();
      const result = await runHub(client, area, operation, { input });
      expect(calls.map((call) => call.input.operation), `${area} ${operation}`).toEqual([operation]);
      expect(confirmed(), `${area} ${operation}`).toBe(0);
      expect(result.confirmation_required, `${area} ${operation}`).toBe(true);
      expect(String(result.next_step), `${area} ${operation}`).toMatch(/^comvenio action confirm --preview-id p-1 --confirmation-token=t{43} --idempotency-key [0-9a-f-]{36}$/u);
    }
  });

  test("show reads without a key; remove is a write with a key and no preview", async () => {
    const { calls, client, confirmed } = recorder();
    await runHub(client, "payment-date", "show", { input: '{"entry_id": "e"}' });
    await runHub(client, "document-group", "show", { input: '{"group_id": "g"}' });
    await runHub(client, "document-group", "remove", { input: '{"group_id": "g", "entry_id": "e"}' });
    expect(calls.map((call) => call.idempotency_key === undefined)).toEqual([true, true, false]);
    expect(confirmed()).toBe(0);
  });

  test("--department is refused before any call — both areas belong to the whole club", async () => {
    for (const area of ["payment-date", "document-group"]) {
      const { calls, client } = recorder();
      await expect(runHub(client, area, "show", { input: "{}", department: "22222222-2222-4222-8222-222222222222" })).rejects.toThrow("--department");
      expect(calls).toEqual([]);
    }
  });
});

// finance-audit-assignment v1 § 8: list reads, create ends with the preview and the confirm command,
// end is confirmed by the command itself like a revoked grant; the area belongs to the whole club.
describe("finance run audit-assignment", () => {
  const token = "t".repeat(43);
  function recorder() {
    const calls: Array<{ action_id: string; input: Record<string, unknown>; idempotency_key?: string }> = [];
    let confirmed = 0;
    const client = {
      async callAction(input: { action_id: string; input: Record<string, unknown>; idempotency_key?: string }) {
        calls.push(input);
        if (input.input.operation === "list" || input.input.operation === "candidates") return { status: "completed", result: [] };
        return { widget: "confirmation", data: { preview: { preview_id: "p-1", safe_summary: "Vorschau" } }, confirmation: { preview_id: "p-1", confirmation_token: token, idempotency_key: "k" } };
      },
      async confirm() { confirmed++; return { status: "completed" }; },
    } as unknown as CliConnectorClient;
    return { calls, client, confirmed: () => confirmed };
  }

  test("the area names the action; the data of the club must be open", () => {
    expect(FINANCE_AREAS["audit-assignment"]).toBe("cai.finance.48.audit_assignment");
    expect(needsFinanceUnlock("cai.finance.48.audit_assignment")).toBe(true);
  });

  test("list reads without a key", async () => {
    const { calls, client, confirmed } = recorder();
    await runHub(client, "audit-assignment", "list", { input: '{"include_ended": true}' });
    expect(calls.map((call) => [call.action_id, call.input.operation, call.idempotency_key === undefined])).toEqual([["cai.finance.48.audit_assignment", "list", true]]);
    expect(calls[0]?.input).toMatchObject({ include_ended: true });
    expect(confirmed()).toBe(0);
  });

  test("create ends with the preview and the confirm command, never with a confirmation", async () => {
    const { calls, client, confirmed } = recorder();
    const result = await runHub(client, "audit-assignment", "create", { input: '{"finance_plan_id": "p", "user_id": "u", "valid_until": "2027-03-31"}' });
    expect(calls.map((call) => call.input.operation)).toEqual(["create"]);
    expect(confirmed()).toBe(0);
    expect(result.confirmation_required).toBe(true);
    expect(String(result.next_step)).toMatch(/^comvenio action confirm --preview-id p-1 --confirmation-token=t{43} --idempotency-key [0-9a-f-]{36}$/u);
  });

  test("end is confirmed by the command itself", async () => {
    const { calls, client, confirmed } = recorder();
    await runHub(client, "audit-assignment", "end", { input: '{"assignment_id": "a"}' });
    expect(calls.map((call) => call.input.operation)).toEqual(["end"]);
    expect(confirmed()).toBe(1);
  });

  // v1.3 § 5 (T10): candidates reads without a key; --plan names the plan (finance_plan_id).
  test("candidates reads without a key; --plan is the plan", async () => {
    const { calls, client, confirmed } = recorder();
    await runHub(client, "audit-assignment", "candidates", { plan: "plan-1" });
    await runHub(client, "audit-assignment", "candidates", { input: '{"finance_plan_id": "plan-2"}' });
    expect(calls.map((call) => [call.input.operation, call.input.finance_plan_id, call.idempotency_key === undefined])).toEqual([["candidates", "plan-1", true], ["candidates", "plan-2", true]]);
    expect(confirmed()).toBe(0);
  });

  test("candidates without a plan is refused before any call; --plan is refused elsewhere", async () => {
    const { calls, client } = recorder();
    await expect(runHub(client, "audit-assignment", "candidates", {})).rejects.toThrow("--plan");
    await expect(runHub(client, "audit-assignment", "list", { plan: "plan-1" })).rejects.toThrow("--plan");
    expect(calls).toEqual([]);
  });

  // v1.4 § 2.5: the resend is a write with its own key; the command confirms it like end.
  test("notice is confirmed by the command itself", async () => {
    const { calls, client, confirmed } = recorder();
    await runHub(client, "audit-assignment", "notice", { input: '{"assignment_id": "a"}' });
    expect(calls.map((call) => call.input.operation)).toEqual(["notice"]);
    expect(calls[0]?.idempotency_key).toBeDefined();
    expect(confirmed()).toBe(1);
  });

  test("--department is refused before any call", async () => {
    const { calls, client } = recorder();
    await expect(runHub(client, "audit-assignment", "list", { input: "{}", department: "22222222-2222-4222-8222-222222222222" })).rejects.toThrow("--department");
    expect(calls).toEqual([]);
  });
});

// v2 § 6.2: confirming a year needs the person's own declaration, which only the web app shows.
describe("finance pruefung --kennzeichnen", () => {
  test("die Hilfe sagt, wer bestätigt und wo; kein Beispiel zeigt es mehr als Weg des CLI", () => {
    const cli = cac("comvenio");
    registerFinanceCommands(cli);
    const command = cli.commands.find((entry) => entry.name === "finance")!;
    const option = command.options.find((entry) => entry.name === "kennzeichnen")!;
    expect(option.description).toContain("Web-App");
    expect(command.examples.map((example) => (typeof example === "function" ? example("comvenio") : example)).filter((example) => example.includes("--kennzeichnen"))).toEqual([]);
    for (const article of ["docs/finanzen.md", "docs/en/finanzen.md"]) {
      const text = readFileSync(join(import.meta.dir, "..", article), "utf8");
      expect(text.split("\n").filter((line) => line.trimStart().startsWith("comvenio finance pruefung") && line.includes("--kennzeichnen")), article).toEqual([]);
    }
  });
});

// finance-audit-assignment v2 § 12: the commands for an auditor without an account. The options and the
// ids after the operation become the input of cai.finance.48; the code comes back in the answer only.
describe("finance run audit-assignment: Prüfer ohne Konto (v2 § 12)", () => {
  const ID = "99999999-9999-4999-8999-999999999999";
  const DEVICE = "d0d0d0d0-d0d0-40d0-80d0-d0d0d0d0d0d0";
  const READS = ["list", "candidates", "access_summary", "access_events"];
  function recorder() {
    const calls: Array<{ action_id: string; input: Record<string, unknown>; idempotency_key?: string }> = [];
    let confirmed = 0;
    const client = {
      async callAction(input: { action_id: string; input: Record<string, unknown>; idempotency_key?: string }) {
        calls.push(input);
        if (READS.includes(String(input.input.operation))) return { status: "completed", result: [] };
        return { widget: "confirmation", confirmation: { preview_id: "p-1", confirmation_token: "t".repeat(43), idempotency_key: "k" } };
      },
      async confirm() { confirmed++; return { status: "completed", result: { link: { code: "K7M4-Q9TP" } } }; },
    } as unknown as CliConnectorClient;
    return { calls, client, confirmed: () => confirmed };
  }

  test("create: die Optionen werden die Eingabe; der Befehl endet mit der Vorschau", async () => {
    const { calls, client, confirmed } = recorder();
    const opts = { plan: "plan-1", name: "Erika Muster", email: "erika@example.org", appointmentBasis: "Mitgliederversammlung 2026", until: "2027-03-31" };
    const result = await runHub(client, "audit-assignment", "create", opts);
    await runHub(client, "audit-assignment", "create", { ...opts, confirmSimilarName: true });
    const input = {
      operation: "create", finance_plan_id: "plan-1", auditor: { name: "Erika Muster", email: "erika@example.org" },
      appointment_basis: "Mitgliederversammlung 2026", valid_until: "2027-03-31",
    };
    expect(calls.map((call) => call.input)).toEqual([input, { ...input, confirm_similar_name: true }]);
    expect(confirmed()).toBe(0);
    expect(String(result.next_step)).toStartWith("comvenio action confirm --preview-id p-1 ");
  });

  test("reissue und device-remove bestätigt der Befehl selbst; extend endet mit der Vorschau wie create", async () => {
    const { calls, client, confirmed } = recorder();
    const done = await runHub(client, "audit-assignment", "reissue", {}, [ID]);
    expect(done).toMatchObject({ result: { link: { code: "K7M4-Q9TP" } } });
    await runHub(client, "audit-assignment", "device-remove", {}, [ID, DEVICE]);
    expect(confirmed()).toBe(2);
    const extended = await runHub(client, "audit-assignment", "extend", { until: "2027-06-30" }, [ID]);
    expect(confirmed()).toBe(2);
    expect(extended.confirmation_required).toBe(true);
    expect(calls.map((call) => call.input)).toEqual([
      { operation: "reissue", assignment_id: ID },
      { operation: "device_remove", assignment_id: ID, device_id: DEVICE },
      { operation: "extend", assignment_id: ID, valid_until: "2027-06-30" },
    ]);
  });

  // The parser of the command line turns a bare number into a Number and drops leading zeros.
  test("eine reine Zahl als Name, E-Mail oder Beschluss bleibt der getippte Text", async () => {
    const cli = cac("comvenio");
    registerFinanceCommands(cli);
    const argv = ["bun", "comvenio", "finance", "run", "audit-assignment", "create", "--plan", "plan-1", "--name", "0815", "--email=007", "--appointment-basis", "2026", "--until", "2027-03-31"];
    cli.parse(argv, { run: false });
    const opts = auditTextOptions(cli.options as FinanceCommandOpts, cli.rawArgs);
    expect([opts.name, opts.email, opts.appointmentBasis]).toEqual(["0815", "007", "2026"]);
    const { calls, client } = recorder();
    await runHub(client, "audit-assignment", "create", opts);
    expect(calls[0]?.input).toMatchObject({ auditor: { name: "0815", email: "007" }, appointment_basis: "2026" });
    // A text stays as it is, a missing option stays missing.
    expect(auditTextOptions({ name: "Erika Muster" }, ["--name", "Erika Muster"])).toEqual({ name: "Erika Muster" });
  });

  test("das Vier-Augen-Prinzip schaltet erst eine Bestätigung ab: der Befehl endet mit der Vorschau", async () => {
    const { calls, client, confirmed } = recorder();
    const result = await runHub(client, "settings", "four_eyes_off", {});
    expect(calls.map((call) => call.input)).toEqual([{ operation: "four_eyes_off" }]);
    expect(confirmed()).toBe(0);
    expect(String(result.next_step)).toStartWith("comvenio action confirm --preview-id p-1 ");
  });

  test("access-summary, access-events und list --kinds lesen ohne Schlüssel", async () => {
    const { calls, client } = recorder();
    await runHub(client, "audit-assignment", "access-summary", {}, [ID]);
    await runHub(client, "audit-assignment", "access-events", { kinds: "read, BUNDLE" }, [ID]);
    await runHub(client, "audit-assignment", "list", { kinds: "ACCOUNT,LINK" });
    expect(calls.map((call) => [call.input, call.idempotency_key === undefined])).toEqual([
      [{ operation: "access_summary", assignment_id: ID }, true],
      [{ operation: "access_events", assignment_id: ID, kinds: ["READ", "BUNDLE"] }, true],
      [{ operation: "list", kinds: ["ACCOUNT", "LINK"] }, true],
    ]);
  });

  test("auch end und notice nehmen die Kennung hinter der Operation; --input bleibt möglich", async () => {
    const { calls, client } = recorder();
    await runHub(client, "audit-assignment", "end", {}, [ID]);
    await runHub(client, "audit-assignment", "reissue", { input: JSON.stringify({ assignment_id: ID }) });
    expect(calls.map((call) => call.input)).toEqual([{ operation: "end", assignment_id: ID }, { operation: "reissue", assignment_id: ID }]);
  });

  test("eine fehlende oder überzählige Kennung und eine Option am falschen Ort enden vor jedem Aufruf", async () => {
    const { calls, client } = recorder();
    await expect(runHub(client, "audit-assignment", "reissue", {})).rejects.toThrow("<id>");
    await expect(runHub(client, "audit-assignment", "device-remove", {}, [ID])).rejects.toThrow("<device_id>");
    await expect(runHub(client, "audit-assignment", "extend", {}, [ID])).rejects.toThrow("--until");
    await expect(runHub(client, "audit-assignment", "reissue", {}, [ID, DEVICE])).rejects.toThrow(DEVICE);
    await expect(runHub(client, "audit-assignment", "list", {}, [ID])).rejects.toThrow(ID);
    await expect(runHub(client, "audit-assignment", "reissue", { until: "2027-06-30" }, [ID])).rejects.toThrow("--until");
    await expect(runHub(client, "audit-assignment", "end", { kinds: "READ" }, [ID])).rejects.toThrow("--kinds");
    expect(calls).toEqual([]);
  });

  test("die neuen Optionen gelten nur für audit-assignment und enden sonst vor der Anmeldung", () => {
    for (const [option, value] of [["email", "a@b.de"], ["appointmentBasis", "x"], ["until", "2027-01-01"], ["confirmSimilarName", true], ["kinds", "LINK"]] as const) {
      expect(() => assertAuditOptions("run", "money-account", { [option]: value }), option).toThrow("audit-assignment");
      expect(() => assertAuditOptions("plan-list", undefined, { [option]: value }), option).toThrow("audit-assignment");
    }
    expect(() => assertAuditOptions("run", "audit-assignment", { kinds: "LINK" })).not.toThrow();
    expect(() => assertAuditOptions("plan-list", undefined, {})).not.toThrow();
  });
});

// finanz-pruefsicherheit v1c: package and packages of an audit export read without a key or confirmation.
describe("finance run audit-export package", () => {
  function recorder() {
    const calls: Array<{ action_id: string; input: Record<string, unknown>; idempotency_key?: string }> = [];
    const bytes = Buffer.from("PK-paket");
    const client = {
      async callAction(input: { action_id: string; input: Record<string, unknown>; idempotency_key?: string }) {
        calls.push(input);
        if (input.input.operation === "package") {
          return { status: "completed", result: { content_type: "application/zip", size_bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex"), content_base64: bytes.toString("base64") } };
        }
        return { status: "completed", result: [] };
      },
      async confirm() { throw new Error("no confirmation expected"); },
    } as unknown as CliConnectorClient;
    return { calls, client, bytes };
  }

  test("packages reads without a key", async () => {
    const { calls, client } = recorder();
    await runHub(client, "audit-export", "packages", { input: '{"plan_id": "p", "export_id": "e"}' });
    expect(calls.map((call) => [call.action_id, call.input.operation, call.idempotency_key === undefined])).toEqual([["cai.finance.30.audit_export", "packages", true]]);
  });

  test("package with --out writes the file after checking the checksum", async () => {
    const { calls, client, bytes } = recorder();
    const out = join(mkdtempSync(join(tmpdir(), "pkg-")), "paket.zip");
    const result = await runHub(client, "audit-export", "package", { input: '{"plan_id": "p", "export_id": "e"}', out });
    expect(calls.map((call) => [call.input.operation, call.idempotency_key === undefined])).toEqual([["package", true]]);
    expect(readFileSync(out).equals(bytes)).toBe(true);
    expect(result).toMatchObject({ written: out, size_bytes: bytes.byteLength });
  });
});

// steuerprofil v2.4 § C, v2 § 5, v2.2 § A: the three areas belong to the whole club; closing a case by
// hand and finalizing a key end with the preview, delete is confirmed by the command itself.
describe("finance run tax-clarification, tax-declaration, input-tax-key", () => {
  const token = "t".repeat(43);
  function recorder() {
    const calls: Array<{ action_id: string; input: Record<string, unknown>; idempotency_key?: string }> = [];
    let confirmed = 0;
    const client = {
      async callAction(input: { action_id: string; input: Record<string, unknown>; idempotency_key?: string }) {
        calls.push(input);
        if (["list", "show"].includes(String(input.input.operation))) return { status: "completed", result: [] };
        return { widget: "confirmation", data: { preview: { preview_id: "p-1", safe_summary: "Vorschau" } }, confirmation: { preview_id: "p-1", confirmation_token: token, idempotency_key: "k" } };
      },
      async confirm() { confirmed++; return { status: "completed" }; },
    } as unknown as CliConnectorClient;
    return { calls, client, confirmed: () => confirmed };
  }

  test("the areas name their actions; the data of the club must be open", () => {
    expect(FINANCE_AREAS["tax-clarification"]).toBe("cai.finance.49.tax_clarification");
    expect(FINANCE_AREAS["tax-declaration"]).toBe("cai.finance.50.tax_declaration");
    expect(FINANCE_AREAS["input-tax-key"]).toBe("cai.finance.51.input_tax_key");
    for (const id of Object.values(FINANCE_AREAS).filter((action) => /\.(49|50|51)\./u.test(action))) expect(needsFinanceUnlock(id)).toBe(true);
  });

  test("list reads without a key and without a confirmation", async () => {
    const { calls, client, confirmed } = recorder();
    await runHub(client, "tax-clarification", "list", { input: '{"period": "2026", "status": "OPEN"}' });
    expect(calls.map((call) => [call.action_id, call.input.operation, call.idempotency_key === undefined])).toEqual([["cai.finance.49.tax_clarification", "list", true]]);
    expect(calls[0]?.input).toMatchObject({ period: "2026", status: "OPEN" });
    expect(confirmed()).toBe(0);
  });

  test("resolve and finalize end with the preview and the confirm command", async () => {
    for (const [area, operation, input] of [
      ["tax-clarification", "resolve", '{"clarification_id": "c", "seen_revision": 1, "status": "NOT_APPLICABLE", "reason": "r"}'],
      ["input-tax-key", "finalize", '{"key_id": "k", "share_bp": 4800}'],
    ] as const) {
      const { calls, client, confirmed } = recorder();
      const result = await runHub(client, area, operation, { input });
      expect(calls.map((call) => call.input.operation)).toEqual([operation]);
      expect(confirmed()).toBe(0);
      expect(result.confirmation_required).toBe(true);
      expect(String(result.next_step)).toMatch(/^comvenio action confirm --preview-id p-1 --confirmation-token=t{43} --idempotency-key [0-9a-f-]{36}$/u);
    }
  });

  test("delete is confirmed by the command itself", async () => {
    const { calls, client, confirmed } = recorder();
    await runHub(client, "tax-declaration", "delete", { input: '{"declaration_id": "d"}' });
    expect(calls.map((call) => call.input.operation)).toEqual(["delete"]);
    expect(confirmed()).toBe(1);
  });

  test("--department is refused before any call", async () => {
    const { calls, client } = recorder();
    for (const area of ["tax-clarification", "tax-declaration", "input-tax-key"]) {
      await expect(runHub(client, area, "list", { input: "{}", department: "22222222-2222-4222-8222-222222222222" })).rejects.toThrow("--department");
    }
    expect(calls).toEqual([]);
  });
});
